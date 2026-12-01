// 2026-11-28：在 Rust 统一生成规范 JSON 和内容摘要，避免前端重新计算证据身份。
use serde_json::Value;
use sha2::{Digest, Sha256};

pub fn bytes(value: &[u8]) -> String { format!("{:x}", Sha256::digest(value)) }

pub fn canonical(value: &Value) -> String {
    match value {
        Value::Array(items) => format!("[{}]", items.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(items) => {
            let mut entries: Vec<_> = items.iter().collect();
            entries.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            format!("{{{}}}", entries.into_iter().map(|(key, item)| format!("{}:{}", serde_json::json!(key), canonical(item))).collect::<Vec<_>>().join(","))
        }
        Value::Number(n) => js_number(n.as_f64().expect("finite JSON number")),
        _ => value.to_string(),
    }
}

fn js_number(value: f64) -> String {
    if value == 0.0 { return "0".into(); }
    let mut buffer = ryu::Buffer::new();
    let s = buffer.format_finite(value.abs());
    let (coefficient, exponent) = s.split_once('e').map_or((s, 0), |(a, b)| (a, b.parse::<i32>().expect("ryu exponent")));
    let decimal = coefficient.find('.').unwrap_or(coefficient.len()) as i32;
    let digits = coefficient.replace('.', "");
    let without_leading = digits.trim_start_matches('0');
    let position = decimal + exponent - (digits.len() - without_leading.len()) as i32;
    let digits = without_leading.trim_end_matches('0');
    let sign = if value.is_sign_negative() { "-" } else { "" };
    match position {
        1..=21 if position as usize >= digits.len() => format!("{sign}{digits}{}", "0".repeat(position as usize - digits.len())),
        1..=21 => format!("{sign}{}.{}", &digits[..position as usize], &digits[position as usize..]),
        -5..=0 => format!("{sign}0.{}{digits}", "0".repeat((-position) as usize)),
        _ => {
            let tail = if digits.len() == 1 { String::new() } else { format!(".{}", &digits[1..]) };
            format!("{sign}{}{tail}e{:+}", &digits[..1], position - 1)
        }
    }
}

pub fn json(value: &Value) -> String { bytes(canonical(value).as_bytes()) }

pub fn valid(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
