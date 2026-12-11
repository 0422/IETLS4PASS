// 2027-01-11?Rust ???????????? Schema ??????
// 2026-11-28：校验本项目报告协议使用的 JSON Schema 关键字。
use serde_json::Value;
use std::{collections::HashSet,sync::OnceLock};

const SESSION:&str=include_str!("../../../shared/contracts/ai-teacher/schemas/session-analysis.v1.json");

pub(super) fn candidate(value:&Value)->bool{
    static ROOT:OnceLock<Value>=OnceLock::new();
    let root=ROOT.get_or_init(||serde_json::from_str(super::model::LISTENING_SCHEMA).expect("listening schema"));
    accepts(root,root,value,0)
}

pub(super) fn report(value:&Value)->bool{
    static ROOT:OnceLock<Value>=OnceLock::new();
    let root=ROOT.get_or_init(||serde_json::from_str(SESSION).expect("session analysis schema"));
    accepts(root,root,value,0)
}

fn accepts(root:&Value,schema:&Value,value:&Value,depth:usize)->bool{
    if depth>70{return false;}
    if let Some(valid)=schema.as_bool(){return valid;}
    let Some(fields)=schema.as_object() else{return false;};
    let child=|schema:&Value,value:&Value| accepts(root,schema,value,depth+1);
    fields.iter().all(|(key,rule)|match key.as_str(){
        "$schema"|"$defs"|"title"|"description" => true,
        "$ref"=>rule.as_str().and_then(|reference|reference.strip_prefix('#'))
            .and_then(|pointer|root.pointer(pointer)).is_some_and(|target|child(target,value)),
        "const"=>rule==value,
        "enum"=>rule.as_array().is_some_and(|values|values.contains(value)),
        "type"=>match rule.as_str(){
            Some("object")=>value.is_object(),
            Some("array")=>value.is_array(),
            Some("string")=>value.is_string(),
            Some("boolean")=>value.is_boolean(),
            Some("integer")=>value.as_f64().is_some_and(|value|value.fract()==0.0),
            Some("number")=>value.is_number(),
            Some("null")=>value.is_null(),
            _=>false,
        },
        "anyOf"=>rule.as_array().is_some_and(|branches|branches.iter().any(|branch|child(branch,value))),
        "oneOf"=>rule.as_array().is_some_and(|branches|branches.iter().filter(|branch|child(branch,value)).take(2).count()==1),
        "required"=>value.as_object().is_none_or(|value|rule.as_array().is_some_and(|keys|
            keys.iter().all(|key|key.as_str().is_some_and(|key|value.contains_key(key))))),
        "properties"=>value.as_object().is_none_or(|value|rule.as_object().is_some_and(|properties|
            properties.iter().all(|(key,schema)|value.get(key).is_none_or(|value|child(schema,value))))),
        "additionalProperties"=>value.as_object().is_none_or(|value|value.iter()
            .all(|(key,value)|schema["properties"].get(key).is_some()||child(rule,value))),
        "items"=>value.as_array().is_none_or(|items|items.iter().all(|item|child(rule,item))),
        "uniqueItems"=>rule.as_bool().is_some_and(|enabled|!enabled||value.as_array().is_none_or(|items|{
            let mut seen=HashSet::new();
            items.iter().all(|item|seen.insert(item))
        })),
        "minItems"|"maxItems"=>rule.as_u64().is_some_and(|limit|value.as_array()
            .is_none_or(|items|within(items.len(),limit,key=="minItems"))),
        "minLength"|"maxLength"=>rule.as_u64().is_some_and(|limit|value.as_str()
            .is_none_or(|text|within(text.chars().count(),limit,key=="minLength"))),
        "pattern"=>rule.as_str().and_then(|pattern|regex::Regex::new(pattern).ok())
            .is_some_and(|pattern|value.as_str().is_none_or(|text|pattern.is_match(text))),
        "format"=>rule=="date-time"&&value.as_str().is_none_or(|text|super::adapters::date(text).is_some()),
        "minimum"=>rule.as_f64().is_some_and(|minimum|value.as_f64().is_none_or(|number|number>=minimum)),
        _=>false,
    })
}

fn within(count:usize,limit:u64,minimum:bool)->bool{
    if minimum{count as u64>=limit}else{count as u64<=limit}
}
