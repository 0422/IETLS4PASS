// 2026-11-28：听力证据从同一份本机题源生成，保留题号归属和历史版本边界。
use super::{contracts::{AttemptDetail, LearningAttempt, Missing, Quality, Subject}, evidence::{self, Anchor, Kind, Material, Reference, Snapshot, Source}, hash, repository as repo};
use crate::store::{self, Database};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value,json};
use std::collections::{BTreeMap,BTreeSet,HashMap};
use std::sync::OnceLock;

pub fn valid_digest(value: &str) -> bool { hash::valid(value) }

#[derive(Clone, Deserialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct SourceRequest {
    pub bank_id: String,
    pub exam_id: String,
    pub section: u8,
    pub relative: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct OpenedSource { pub text: String, pub token: String, pub source_hash: String }

#[derive(Clone)]
pub struct Capture {
    pub request: SourceRequest,
    pub source_hash: String,
    pub material: Material,
    pub expires_at_ms: i64,
}

pub const MARK_PREFIXES: [&str; 3] = ["question:", "transcript-attempt:", "explanation-attempt:"];
pub const REASONS: [&str; 10] = ["word","phrase","unheard","pronunciation","connected_speech","grammar","meaning","location","other","unknown"];

fn values(value: &Value) -> &[Value] { value.as_array().map_or(&[], Vec::as_slice) }
fn qid(value: &Value, section: u8) -> Option<String> {
    let number = value.as_u64().or_else(|| {
        let value = value.as_str()?;
        value.strip_prefix('q').unwrap_or(value).parse().ok()
    })?;
    let first = u64::from(section.saturating_sub(1)) * 10 + 1;
    (first..first+10).contains(&number).then(||format!("q{number}"))
}
fn names(value: &Value) -> String {
    if let Some(value) = value.as_str() { value.trim().into() }
    else if let Some(value) = value.as_u64() { value.to_string() }
    else { String::new() }
}
fn number(value: &Value) -> Option<u64> {
    let value=names(value);
    let digits=value.split(|c:char| !c.is_ascii_digit()).filter(|chunk|!chunk.is_empty()).collect::<Vec<_>>();
    if digits.len()!=1 { return None; }
    digits[0].parse().ok()
}

fn plain(raw: &str) -> String {
    static UNSAFE: OnceLock<regex::Regex> = OnceLock::new();
    static ATTR: OnceLock<regex::Regex> = OnceLock::new();
    let raw = UNSAFE.get_or_init(||regex::Regex::new(r"(?is)<!--.*?-->|<(script|style)[^>]*>[^<]*(?:</(?:script|style)\s*>|$)").unwrap())
        .replace_all(raw," ");
    let raw = ATTR.get_or_init(||regex::Regex::new(r"(?is)<input\b[^>]*>|</?(?:td|th|tr)\b[^>]*>|<[^>]*>").unwrap())
        .replace_all(&raw,|capture:&regex::Captures<'_>|{
            let tag=capture[0].to_ascii_lowercase();
            if tag.starts_with("<input") { " [空格] ".to_owned() }
            else if tag.starts_with("</td") || tag.starts_with("</th") { " | ".to_owned() }
            else { " ".to_owned() }
        });
    raw.replace("&nbsp;"," ").replace("&amp;","&").replace("&#39;","'").replace("&quot;","\"")
        .split_whitespace().collect::<Vec<_>>().join(" ")
}

fn add(output:&mut Vec<(Kind,Anchor,String)>, kind:Kind, anchor:Anchor, text:&str) {
    let text=plain(text);
    if !text.is_empty() && text.len()<=24*1024 { output.push((kind,anchor,text)); }
}
fn timed(value:&Value)->Option<u64> {
    let seconds=value.as_f64().or_else(||value.as_str()?.parse().ok())?;
    (seconds.is_finite() && (0.0..=24.0*3600.0).contains(&seconds)).then(||(seconds*1000.0).round() as u64)
}

fn path_token(path:&str)->String {
    let hex=path.bytes().map(|b|format!("{b:02x}")).collect::<String>();
    format!("ref:{hex}")
}
pub fn decoded_path(reference:&str)->Option<String>{
    let bytes=reference.strip_prefix("ref:")?;
    if !bytes.is_ascii() || bytes.len()%2!=0 {return None;}
    let raw=(0..bytes.len()).step_by(2).map(|i|u8::from_str_radix(&bytes[i..i+2],16)).collect::<Result<Vec<_>,_>>().ok()?;
    String::from_utf8(raw).ok()
}
fn wav_duration(bytes:&[u8])->Option<u64>{
    if bytes.get(0..4)?!=b"RIFF" || bytes.get(8..12)?!=b"WAVE" {return None;}
    let mut position=12;
    let mut rate=None;
    while position+8<=bytes.len(){
        let name=&bytes[position..position+4];
        let len=u32::from_le_bytes(bytes[position+4..position+8].try_into().ok()?) as usize;
        let from=position+8;
        let end=from.checked_add(len)?;
        if end>bytes.len(){return None;}
        if name==b"fmt " && len>=16 && bytes[from..from+2]==[1,0] {
            rate=Some(u64::from(u32::from_le_bytes(bytes[from+8..from+12].try_into().ok()?)));
        }
        if name==b"data" {return Some((len as u64*1000)/rate.filter(|r|*r>0)?);}
        position=end+(len%2);
    }
    None
}

// 2026-11-28：从本地 MPEG Layer III 帧读取时长，仅在完整可验证的文件上提供定位。
fn mp3_duration(bytes:&[u8])->Option<u64>{
    const MPEG1:[u64;16]=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0];
    const MPEG2:[u64;16]=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0];
    let mut position=0;
    if bytes.starts_with(b"ID3"){
        let header=bytes.get(..10)?;
        let mut size=0;
        for byte in &header[6..10]{
            if byte&128!=0{return None;}
            size=(size<<7)|usize::from(*byte);
        }
        position=10+size+if header[3]==4&&header[5]&16!=0{10}else{0};
    }
    let mut samples=0u64;
    let mut frequency=None;
    while position<bytes.len(){
        let remaining=bytes.get(position..)?;
        if remaining.len()==128&&remaining.starts_with(b"TAG"){break;}
        let word=u32::from_be_bytes(remaining.get(..4)?.try_into().ok()?);
        if word>>21!=0x7ff || (word>>17)&3!=1{return None;}
        let version=(word>>19)&3;
        let divisor=match version{3=>1,2=>2,0=>4,_=>return None};
        let rate=[44100,48000,32000].get(((word>>10)&3) as usize)?/divisor;
        if frequency.is_some_and(|previous|previous!=rate){return None;}
        frequency=Some(rate);
        let index=((word>>12)&15) as usize;
        let (bitrate,frame_samples)=if version==3{(MPEG1[index],1152)}else{(MPEG2[index],576)};
        if bitrate==0{return None;}
        let frame=(frame_samples/8)*bitrate*1000/rate+u64::from((word>>9)&1);
        if frame<4 || frame as usize>remaining.len(){return None;}
        samples+=frame_samples;
        position+=frame as usize;
    }
    (samples>0).then_some(samples*1000/frequency?)
}

pub fn media_duration(bytes:&[u8])->Option<u64>{
    wav_duration(bytes).or_else(||mp3_duration(bytes))
}
fn reference(db:&Database, bank:&str, path:&str,kind:Kind)->Option<Reference>{
    let reference=path_token(path);
    if reference.len()>240 {return None;}
    let ext=path.rsplit('.').next()?.to_ascii_lowercase();
    if !match kind {Kind::Audio=>matches!(ext.as_str(),"wav"|"mp3"|"m4a"|"ogg"|"aac"|"flac"),Kind::Image=>matches!(ext.as_str(),"jpg"|"jpeg"|"png"|"gif"|"webp"|"avif"|"svg"),_=>false}{return None;}
    let bytes=store::bank::teacher_listening_bytes(db,bank,path,false).ok()?;
    Some(Reference {kind,source:Source::Bank,reference,content_hash:hash::bytes(&bytes),
        duration_ms:if kind==Kind::Audio {media_duration(&bytes)} else {None}})
}

// 2026-11-28：用目录登记和源文件两层身份核对，模型从不取得原始导出对象。
pub fn open(db:&Database, request:SourceRequest)->Result<(String,Capture),String>{
    if !(1..=4).contains(&request.section) {return Err("TEACHER_SOURCE_MISMATCH".into());}
    let doc={
        let connection=db.lock()?;
        store::teacher_listening_catalog(&connection,&request.bank_id)?
    };
    let (text, audio)=if let Some(file)=&request.relative {
        let entry=values(&doc["catalog"]["entries"]).iter()
            .find(|entry|entry["file"]==*file && (entry["examId"]==request.exam_id ||
                entry["title"].as_str().and_then(|title|cambridge(title,request.section)).as_deref()==Some(&request.exam_id) ||
                cambridge(file, request.section).as_deref()==Some(&request.exam_id)))
            .ok_or("TEACHER_SOURCE_MISMATCH")?;
        let raw=store::bank::teacher_listening_bytes(db,&request.bank_id,file,true)?;
        (String::from_utf8(raw).map_err(|_|"TEACHER_SOURCE_MISMATCH")?,entry["audio"].as_str().map(str::to_owned))
    }else{
        if !doc["parts"].is_array() {return Err("TEACHER_SOURCE_MISMATCH".into());}
        let chosen=doc["sourceName"].as_str().and_then(|name|cambridge(name,request.section))
            .or_else(||doc["title"].as_str().and_then(|name|cambridge(name,request.section)))
            .unwrap_or_else(||format!("section-{}",request.section));
        if chosen!=request.exam_id {return Err("TEACHER_SOURCE_MISMATCH".into());}
        (json!({"format":"ietls4pass-listening-v1","title":doc["title"],"parts":doc["parts"]}).to_string(),None)
    };
    let mut media=Vec::new();
    let raw=text.trim_start_matches('\u{feff}');
    let parsed=serde_json::from_str::<Value>(raw).ok();
    if let Some(audio)=audio.as_deref().and_then(|path|reference(db,&request.bank_id,path,Kind::Audio)){media.push(audio);}
    for item in parsed.as_ref().map_or(&[][..],|source|values(&source["questions"]["images"])).iter().take(20) {
        if let Some(path)=item["file"].as_str(){
            let relative=request.relative.as_deref().and_then(|name|name.rsplit_once('/')).map_or_else(||path.to_owned(),|(parent,_)|format!("{parent}/{path}"));
            if let Some(image)=reference(db,&request.bank_id,&relative,Kind::Image){media.push(image);}
        }
    }
    let (projection,verified)=if let Some(parsed)=parsed {
        project(&parsed,&request,&media)?
    }else{
        // 旧 HTML 仍由现有前端展示。没有可靠的题号与内容投影时，仅作整页参考。
        let mut projection=Vec::new();
        add(&mut projection,Kind::Question,Anchor::default(),raw);
        (projection,false)
    };
    let mut media_hashes=media.iter().map(|media|media.content_hash.clone()).collect::<Vec<_>>();
    media_hashes.sort();
    let source_hash=hash::json(&json!([hash::bytes(text.as_bytes()),media_hashes,"listening-s1-v1"]));
    let mut material=Material {question_key:hash::canonical(&json!([Subject::Listening,request.bank_id,request.exam_id])),
        parser_version:"listening-s1-v1".into(),presented_version:None,text:projection,media};
    if verified {material.presented_version=Some(evidence::material_version(&material));}
    Ok((text,Capture { request,source_hash,material,expires_at_ms:repo::now()+12*60*60*1000 }))
}

fn cambridge(name:&str, section:u8)->Option<String>{
    static REGEX:OnceLock<regex::Regex>=OnceLock::new();
    let capture=REGEX.get_or_init(||regex::Regex::new(r"(?i)(?:剑雅|Cambridge(?:\s+IELTS)?)[ _-]*(\d{1,3})[ _-]*Test[ _-]*(\d{1,2})(?:[ _–—-]*(?:Section|Part|P)[ _-]*([1-4]))?").unwrap()).captures(name)?;
    if capture.get(3).is_some_and(|value|value.as_str()!=section.to_string()){return None;}
    Some(format!("cambridge-{}-{}-{section}",capture[1].parse::<u16>().ok()?,capture[2].parse::<u16>().ok()?))
}

type Projection=Vec<(Kind,Anchor,String)>;
fn item_rows(output:&mut Projection,items:&[Value],section:u8){
    if items.len()!=10{return;}
    for (index,item) in items.iter().enumerate(){
        let anchor=Anchor{question_ids:vec![format!("q{}",(usize::from(section)-1)*10+index+1)],group_id:Some(format!("item:{index}")),..Anchor::default()};
        let prompt=names(&item["prompt"]);
        let choices=values(&item["options"]).iter().map(names).collect::<Vec<_>>().join(" | ");
        add(output,Kind::Question,anchor.clone(),&format!("{prompt} {choices}"));
        if let Some(explanation)=item["explanation"].as_str(){add(output,Kind::Explanation,anchor.clone(),explanation);}
        if !item["answer"].is_null(){add(output,Kind::AnswerKey,anchor,&item["answer"].to_string());}
    }
}

pub fn project(value:&Value, request:&SourceRequest, media:&[Reference])->Result<(Projection,bool),String>{
    let mut output=Vec::new();
    if value["format"]=="ietls4pass-listening-v1" {
        let parts=values(&value["parts"]);
        if parts.iter().filter(|row|row["part"]==request.section).count()!=1 {return Err("TEACHER_SOURCE_MISMATCH".into());}
        let part=parts.iter().find(|row|row["part"]==request.section).unwrap();
        item_rows(&mut output,values(&part["questions"]),request.section);
        return Ok((output,true));
    }
    let meta=&value["meta"];
    let book=number(&meta["book"]);
    let test=number(&meta["test"]);
    let section=number(&meta["section"]);
    if section!=Some(u64::from(request.section)) || book.zip(test).is_none_or(|(book,test)|
        format!("cambridge-{book}-{test}-{}",request.section)!=request.exam_id){return Err("TEACHER_SOURCE_MISMATCH".into());}
    let questions=&value["questions"];
    item_rows(&mut output,values(&questions["items"]),request.section);
    let data=&questions["raw"]["data"];
    let mut nav=HashMap::<String,Vec<String>>::new();
    let mut pages=HashMap::<String,Vec<String>>::new();
    fn navigation(rows:&[Value],section:u8,nav:&mut HashMap<String,Vec<String>>,pages:&mut HashMap<String,Vec<String>>,depth:usize){
        if depth>3{return;}
        for row in rows {
            if row.is_array(){navigation(values(row),section,nav,pages,depth+1);continue;}
            let Some(id)=qid(&row["orderId"],section) else{continue;};
            let code=names(&row["scoreCode"]);
            if !code.is_empty(){nav.entry(code).or_default().push(id.clone());}
            let page=names(&row["pageId"]);
            if !page.is_empty(){pages.entry(page).or_default().push(id);}
        }
    }
    navigation(values(&data["navList"]),request.section,&mut nav,&mut pages,0);
    let lookup=|code:&Value|nav.get(&names(code)).cloned().unwrap_or_default();
    let mut question_codes=HashMap::<String,String>::new();
    let mut blocks=0;
    for row in values(&data["contentList"]) {
        let block=row["content"].as_str().and_then(|raw|serde_json::from_str::<Value>(raw).ok()).unwrap_or_else(||row["content"].clone());
        let code=names(&block["sctype"]);
        if code.is_empty(){continue;}
        let index=blocks;
        blocks+=1;
        let mut ids=lookup(&block["sccode"]);
        for item in values(&block["content"]){ids.extend(lookup(&item["sccode"]));}
        ids.sort();ids.dedup();
        let kind=match code.as_str(){"101"=>"填空说明","201"=>"多选","202"=>"单选","208"=>"匹配","216"=>"表格或填空","223"=>"地图",_=>"题组"};
        let title=match &block["title"]{Value::Array(items)=>items.iter().map(names).collect::<Vec<_>>().join(" | "),value=>names(value)};
        let choices=values(&block["options"]).iter().map(|item|format!("{} {}",names(&item["name"]),names(&item["option"]))).collect::<Vec<_>>().join(" | ");
        let directions=names(&block["head"]);
        for id in &ids{question_codes.insert(id.clone(),code.clone());}
        add(&mut output,Kind::Question,Anchor {question_ids:ids,group_id:Some(format!("export-{index}")),..Anchor::default()},
            &format!("{kind} {directions} {title} {choices}"));
    }
    for row in values(&value["answers"]){
        let Some(id)=qid(&row["questionIndex"],request.section) else{continue;};
        let code=names(&row["scoreCode"]);
        if !code.is_empty() && !lookup(&row["scoreCode"]).contains(&id){continue;}
        let right=names(&row["rightAnswer"]);
        let mut accepted=values(&row["accepted"]).iter().map(names).filter(|value|!value.is_empty()).collect::<Vec<_>>();
        if accepted.is_empty(){accepted=right.split('|').map(str::trim).filter(|text|!text.is_empty()).map(str::to_owned).collect();}
        if !right.is_empty()||!accepted.is_empty(){
            add(&mut output,Kind::AnswerKey,Anchor{question_ids:vec![id.clone()],..Anchor::default()},
                &json!({"answer":right,"accepted":accepted,"groupType":question_codes.get(&id)}).to_string());
        }
    }
    for (index,row) in values(&value["analysis"]).iter().filter(|row|!names(&row["text"]).is_empty()).enumerate(){
        let page=names(&row["pageId"]);
        let mut q=pages.get(&page).cloned().unwrap_or_default();q.sort();q.dedup();
        add(&mut output,Kind::Explanation,Anchor{question_ids:q,page_id:(!page.is_empty()).then_some(page),
            group_id:Some(format!("explanation-{index}")),..Anchor::default()},&names(&row["text"]));
    }
    let audio=media.iter().find(|item|item.kind==Kind::Audio&&item.duration_ms.is_some());
    let sentences=values(&value["listening"]["sentences"]);
    if sentences.is_empty(){
        add(&mut output,Kind::TranscriptSentence,Anchor::default(),&names(&value["listening"]["transcript"]));
    }
    for (index,row) in sentences.iter().filter(|row|!names(&row["en"]).is_empty()).enumerate(){
        let mut q=values(&row["questionIds"]).iter().chain(std::iter::once(&row["questionIndex"])).filter_map(|value|qid(value,request.section)).collect::<Vec<_>>();
        q.sort();q.dedup();
        let mut anchor=Anchor{question_ids:q,sentence_id:Some(format!("sentence-{index}")),..Anchor::default()};
        // 逐句时码不证明其对应某道题，关联题号仅取原资料的显式字段。
        if let Some((audio,start,end))=audio.zip(timed(&row["start"])).zip(timed(&row["end"])).map(|((a,s),e)|(a,s,e)){
            if start<end && audio.duration_ms.is_some_and(|length|end<=length) {
                anchor.start_ms=Some(start);anchor.end_ms=Some(end);anchor.media_hash=Some(audio.content_hash.clone());
            }
        }
        add(&mut output,Kind::TranscriptSentence,anchor,&names(&row["en"]));
    }
    Ok((output,true))
}

pub fn valid_mark(mark:&Value, context:&str, highlight:&Value)->bool{
    mark.is_object() && mark["id"].as_str().is_some_and(super::adapters::id_valid)
        && mark["bankId"].as_str().is_some_and(super::adapters::id_valid)
        && mark["examId"].as_str().is_some_and(super::adapters::id_valid)
        && mark["context"].as_str().is_some_and(|value|value.len()<=9000)
        && mark["note"].as_str().is_some_and(|value|value.len()<=4500)
        && matches!(mark["stage"].as_str(),Some("practice"|"intensive"|"review"|"unknown"))
        && matches!(mark["source"].as_str(),Some("question"|"option"|"explanation"|"transcript"))
        && mark["source"]==context
        && matches!(mark["scope"].as_str(),Some("bank"|"attempt"))
        && mark["sourceHash"].as_str().map_or(mark["sourceHash"].is_null(),hash::valid)
        && mark["createdAt"].as_str().and_then(super::adapters::date).is_some()
        && mark["updatedAt"].as_str().and_then(super::adapters::date).is_some()
        && mark["reasons"].as_array().is_some_and(|items|items.len()<=10&&items.iter().all(|reason|reason.as_str().is_some_and(|reason|REASONS.contains(&reason))))
        && highlight["text"].as_str().is_some_and(|value|value.len()<=2000)
}

// 2026-11-29：题库通用高亮按题源身份定位到本节，纳入同一份学习标注。
fn general_row(connection:&Connection, attempt:&LearningAttempt)->Option<String>{
    let bank=attempt.question.bank_id.as_deref()?;
    let exam=attempt.question.native_question_id.as_deref()?;
    let AttemptDetail::Listening{section,..}=&attempt.detail else {return None;};
    let section=(*section)?;
    if !(1..=4).contains(&section){return None;}
    // 文件夹题源优先按身份匹配目录条目，兼容旧版按 part 编号保存的通用高亮。
    if let Ok(catalog)=store::teacher_listening_catalog(connection,bank) {
        if let Some(entry)=values(&catalog["catalog"]["entries"]).iter().find(|entry|{
            entry["examId"].as_str()==Some(exam)
                || entry["file"].as_str().and_then(|file|cambridge(file,section)).as_deref()==Some(exam)
                || entry["title"].as_str().and_then(|title|cambridge(title,section)).as_deref()==Some(exam)
        }) {
            let entry_id=names(&entry["examId"]);
            if !entry_id.is_empty(){return Some(format!("{bank}:{entry_id}"));}
        }
    }
    let paper=format!("{bank}:part-{section}");
    store::teacher_listening_document(connection,"listening-highlights",&format!("transcript:{paper}")).ok().flatten().is_some()
        .then_some(paper)
}

pub fn mark_entries(db:&Database, attempt:&LearningAttempt, native:&Value)->Result<Vec<Value>,String>{
    let connection=db.lock()?;
    // let snapshot=repo::best_snapshot(&connection,attempt)?.filter(|snapshot|snapshot.manifest.quality==Quality::AtAttempt);
    // 2026-12-20：批量读时复用选定的证据快照和连接，避免重复锁定及解析。
    let snapshot = repo::best_snapshot(&connection, attempt)?;
    marks_for_snapshot(&connection, attempt, native, snapshot.as_ref())
}

pub(super) fn marks_for_snapshot(connection: &Connection, attempt: &LearningAttempt, native: &Value,
    snapshot: Option<&Snapshot>) -> Result<Vec<Value>, String> {
    let snapshot = snapshot.filter(|snapshot| snapshot.manifest.quality == Quality::AtAttempt);
    let mut entries=BTreeMap::new();
    for (i,prefix) in MARK_PREFIXES.iter().enumerate(){
        let id=format!("{prefix}{}",attempt.origin.id);
        let saved=store::teacher_listening_document(&connection,"listening-highlights",&id)?;
        let document=saved.as_ref().unwrap_or(if i==0{&native["questionHighlights"]}else{&Value::Null});
        for highlight in values(document){
            let mark=&highlight["learning"];
            let source=match i{0 if mark["source"]=="option"=>"option",0=>"question",1=>"transcript",_=>"explanation"};
            let Some(text)=highlight["text"].as_str() else{continue;};
            let valid=valid_mark(mark,source,highlight) && mark["scope"]=="attempt"
                && mark["examId"]==attempt.question.native_question_id.as_deref().unwrap_or("");
            let id=if valid { names(&mark["id"]) } else{format!("legacy-{}",hash::json(&json!([i,highlight])))};
            let anchored=valid && mark["bankId"]==attempt.question.bank_id.as_deref().unwrap_or("")
                && mark["sourceHash"].as_str().is_some_and(|hash|native["listeningSourceHash"]==hash);
            let block=names(&highlight["blockId"]);
            let quote=plain(text);
            let matches=snapshot.as_ref().filter(|_|anchored&&!quote.is_empty()).and_then(|snapshot|{
                let mut candidates=snapshot.manifest.items.iter().filter(|item| {
                    let relevant=match source {
                        "question"|"option"=>item.kind==Kind::Question && (item.anchor.group_id.as_deref()==Some(&block)
                            || item.anchor.question_ids.iter().any(|id|id==block.strip_prefix("option-").unwrap_or(&block))),
                        "transcript"=>item.kind==Kind::TranscriptSentence && item.anchor.sentence_id.as_deref()==Some(&format!("sentence-{block}")),
                        _=>item.kind==Kind::Explanation && (item.anchor.group_id.as_deref()==Some(&block)
                            || item.anchor.question_ids.iter().any(|id|id==&block)),
                    };
                    relevant && snapshot.resolve(&item.evidence_id).ok().and_then(|(_,text)|text).is_some_and(|text|text.contains(&quote))
                });
                let item=candidates.next()?;
                candidates.next().is_none().then_some(item)
            });
            let qs=matches.map(|item|item.anchor.question_ids.clone()).unwrap_or_default();
            let row=json!({"markId":id,"source":source,"quote":text,"context":if valid{names(&mark["context"])}else{String::new()},
                "reasons":if valid{mark["reasons"].clone()}else{json!([])},"note":if valid{names(&mark["note"])}else{String::new()},
                "stage":if valid{names(&mark["stage"])}else{"unknown".into()},"questionIds":qs,
                "anchor":if anchored{highlight["blockId"].as_str()}else{None},
                "relatedEvidenceId":matches.map(|item|&item.evidence_id),
                "sourceHash":if anchored{mark["sourceHash"].as_str()}else{None},
                "start":if anchored{highlight["start"].as_u64()}else{None},"end":if anchored{highlight["end"].as_u64()}else{None},
                "updatedAt":if valid{mark["updatedAt"].as_str()}else{None},"selfReported":valid});
            entries.insert(id,row);
        }
    }
    // 2026-11-29：题库通用的精听和解析高亮同样属于本节学习标注，按题源身份并入本次分析。
    if let Some(row)=general_row(&connection,attempt) {
        let mut seen=entries.values().map(|entry|(names(&entry["source"]),names(&entry["anchor"]),names(&entry["quote"])))
            .collect::<BTreeSet<_>>();
        for (prefix,source) in [("transcript:","transcript"),("explanation:","explanation")] {
            let Some(document)=store::teacher_listening_document(&connection,"listening-highlights",&format!("{prefix}{row}"))? else {continue;};
            for highlight in values(&document){
                let Some(text)=highlight["text"].as_str() else{continue;};
                let block=names(&highlight["blockId"]);
                if !seen.insert((source.into(),block.clone(),text.into())){continue;}
                let learning=&highlight["learning"];
                let stored=learning.is_object();
                let id=format!("legacy-{}",hash::json(&json!(["general",source,block,highlight])));
                entries.insert(id.clone(),json!({"markId":id,"source":source,"quote":text,
                    "context":if stored{names(&learning["context"])}else{String::new()},
                    "reasons":if stored{learning["reasons"].clone()}else{json!([])},
                    "note":if stored{names(&learning["note"])}else{String::new()},
                    "stage":if stored{names(&learning["stage"])}else{"unknown".into()},"questionIds":json!([]),
                    "anchor":highlight["blockId"],"relatedEvidenceId":Value::Null,"sourceHash":Value::Null,
                    "start":highlight["start"],"end":highlight["end"],
                    "updatedAt":if stored{learning["updatedAt"].as_str()}else{None},"selfReported":stored}));
            }
        }
    }
    Ok(entries.into_values().collect())
}

pub fn annotation_revision(marks:&[Value])->String {hash::json(&json!(marks))}

pub fn snapshot_for_capture(attempt:&LearningAttempt,native:&Value,mut capture:Capture)->Result<Snapshot,String>{
    let saved=native["listeningSourceHash"].as_str();
    if saved.is_some_and(|old|old!=capture.source_hash) {
        return evidence::build_snapshot(attempt,native,vec![],None);
    }
    if saved.is_none(){capture.material.presented_version=None;}
    let known=super::report::outcomes(attempt);
    let was_exact=capture.material.presented_version.is_some();
    for (_,anchor,_) in &mut capture.material.text {
        anchor.question_ids.retain(|id|known.contains_key(id));
    }
    if was_exact{capture.material.presented_version=Some(evidence::material_version(&capture.material));}
    evidence::build_snapshot(attempt,native,vec![],Some(capture.material))
}

pub fn refresh(snapshot:&Snapshot,attempt:&LearningAttempt,marks:&[Value])->Result<Snapshot,String>{
    let mut snapshot=snapshot.clone();
    snapshot.manifest.items.retain(|item|item.kind!=Kind::Annotation);
    let live=snapshot.manifest.items.iter().map(|item|&item.content_hash).collect::<BTreeSet<_>>();
    snapshot.blobs.retain(|hash,_|live.contains(hash));
    snapshot.manifest.annotation_revision=Some(annotation_revision(marks));
    snapshot.manifest.annotation_count=Some(marks.len());
    for mark in marks {
        let q=values(&mark["questionIds"]).iter().filter_map(|value|value.as_str().map(str::to_owned)).collect();
        let serialized=mark.to_string();
        if snapshot.blobs.values().map(String::len).sum::<usize>()+serialized.len()>evidence::MAX_TEXT {
            if !snapshot.manifest.missing.contains(&Missing::InputBudget){snapshot.manifest.missing.push(Missing::InputBudget);}
            continue;
        }
        evidence::put_text(&mut snapshot,Kind::Annotation,Anchor{question_ids:q,..Anchor::default()},Source::Record,
            format!("mark:{}",hash::bytes(names(&mark["markId"]).as_bytes())),&serialized)?;
    }
    snapshot.manifest.items.sort_by(|a,b|a.evidence_id.cmp(&b.evidence_id));
    snapshot.snapshot_id=format!("snap_{}",hash::json(&json!(snapshot.manifest)));
    snapshot.validate(attempt)?;
    Ok(snapshot)
}

pub fn capture(db:&Database,native_id:&str,capture:Capture)->Result<Quality,String>{
    let (attempt,native)=repo::native_attempt(&*db.lock()?,Subject::Listening,native_id)?;
    if attempt.question.bank_id.as_deref()!=Some(&capture.request.bank_id) ||
        attempt.question.native_question_id.as_deref()!=Some(&capture.request.exam_id) ||
        capture.expires_at_ms<=repo::now(){return Err("TEACHER_SOURCE_MISMATCH".into());}
    let snapshot=snapshot_for_capture(&attempt,&native,capture)?;
    let mut connection=db.lock()?;
    let tx=connection.transaction().map_err(|_|"TEACHER_DATABASE_UNAVAILABLE")?;
    repo::verify_native(&tx,&attempt)?;
    repo::ensure_attempt(&tx,&attempt,repo::now())?;
    repo::save_snapshot(&tx,&attempt,&snapshot,repo::now())?;
    tx.commit().map_err(|_|"TEACHER_DATABASE_UNAVAILABLE")?;
    Ok(snapshot.manifest.quality)
}

// 2026-11-29：优先保留全部授权证据，超出模型预算时按判分、标注与错题优先筛选。
pub fn select_scope(attempt:&LearningAttempt,snapshot:&Snapshot,ids:Vec<String>,kinds:&[Kind],
    input_budget_bytes:usize)->Result<(Vec<String>,usize),String>{
    if ids.len()>600 || kinds.len()>12 {return Err("EVIDENCE_SCOPE_DENIED".into());}
    for id in &ids {
        if !snapshot.item(id).is_some_and(|item|snapshot.shareable(item)){return Err("EVIDENCE_SCOPE_DENIED".into());}
    }
    let outcomes=super::report::listening_outcomes(attempt);
    let mut requested=snapshot.manifest.items.iter().filter(|item|
        snapshot.shareable(item)&&(ids.contains(&item.evidence_id)||kinds.contains(&item.kind))).collect::<Vec<_>>();
    requested.sort_by_key(|item|{
        let priority=match item.kind {
            Kind::ObjectiveResult=>0,
            Kind::UserAnswer=>1,
            Kind::Annotation=>2,
            _ if item.anchor.question_ids.iter().any(|id| matches!(outcomes.get(id),
                Some(super::contracts::Outcome::Incorrect|super::contracts::Outcome::PartiallyCorrect|super::contracts::Outcome::Unanswered)))=>3,
            Kind::Question|Kind::AnswerKey=>4,
            _=>5,
        };
        let order=item.anchor.sentence_id.as_deref().and_then(|id|id.strip_prefix("sentence-"))
            .or_else(||item.anchor.group_id.as_deref().and_then(|id|id.strip_prefix("export-")))
            .or_else(||item.anchor.question_ids.first().and_then(|id|id.strip_prefix('q')))
            .and_then(|index|index.parse::<usize>().ok()).unwrap_or(usize::MAX);
        (priority,order)
    });
    if requested.is_empty(){return Err("TEACHER_SCOPE_EMPTY".into());}
    let all=requested.iter().map(|item|item.evidence_id.clone()).collect::<Vec<_>>();
    match super::model::listening_payload(attempt,snapshot,&all,input_budget_bytes) {
        Ok(_) => return Ok((all,0)),
        Err(error) if error=="MODEL_INPUT_BUDGET" => {},
        Err(error) => return Err(error),
    }
    let mut allowed=Vec::new();
    for item in requested {
        allowed.push(item.evidence_id.clone());
        match super::model::listening_payload(attempt,snapshot,&allowed,input_budget_bytes) {
            Ok(_) => {},
            Err(error) if error=="MODEL_INPUT_BUDGET" => {allowed.pop();},
            Err(error) => return Err(error),
        }
    }
    if allowed.is_empty(){return Err("MODEL_INPUT_BUDGET".into());}
    let omitted=all.len()-allowed.len();
    Ok((allowed,omitted))
}
