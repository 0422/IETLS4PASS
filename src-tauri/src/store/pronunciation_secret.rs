// 2026-12-03：使用 Windows 用户级 DPAPI 加密发音评估密钥，数据库只保存密文。
// #[cfg(windows)]
// pub(super) fn transform(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
// 2026-12-20：复用用户级 DPAPI，发音仍使用原有空上下文，文本连接额外绑定 ID 和服务地址。
pub(super) fn transform(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    transform_bound(input, protect, &[])
}

#[cfg(windows)]
pub(super) fn transform_bound(input: &[u8], protect: bool, context: &[u8]) -> Result<Vec<u8>, String> {
    use std::{ffi::c_void, ptr, slice};

    #[repr(C)]
    struct Blob { len: u32, data: *mut u8 }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(input: *const Blob, description: *const u16, entropy: *const Blob,
            reserved: *mut c_void, prompt: *const c_void, flags: u32, output: *mut Blob) -> i32;
        fn CryptUnprotectData(input: *const Blob, description: *mut *mut u16, entropy: *const Blob,
            reserved: *mut c_void, prompt: *const c_void, flags: u32, output: *mut Blob) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" { fn LocalFree(memory: *mut c_void) -> *mut c_void; }

    let input = Blob { len: input.len().try_into().map_err(|_| "评估密钥过长。")?, data: input.as_ptr().cast_mut() };
    let mut output = Blob { len: 0, data: ptr::null_mut() };
    const UI_FORBIDDEN: u32 = 1;
    let entropy = Blob { len: context.len().try_into().map_err(|_| "凭据上下文过长。")?, data: context.as_ptr().cast_mut() };
    let binding = if context.is_empty() { ptr::null() } else { &entropy as *const Blob };
    // 2026-12-03：DPAPI 不保留输入指针，成功结果由 LocalFree 释放。
    unsafe {
        let status = if protect {
            // CryptProtectData(&input, ptr::null(), ptr::null(), ptr::null_mut(), ptr::null(), UI_FORBIDDEN, &mut output)
            CryptProtectData(&input, ptr::null(), binding, ptr::null_mut(), ptr::null(), UI_FORBIDDEN, &mut output)
        } else {
            // CryptUnprotectData(&input, ptr::null_mut(), ptr::null(), ptr::null_mut(), ptr::null(), UI_FORBIDDEN, &mut output)
            CryptUnprotectData(&input, ptr::null_mut(), binding, ptr::null_mut(), ptr::null(), UI_FORBIDDEN, &mut output)
        };
        if status == 0 || output.data.is_null() { return Err("无法通过当前 Windows 帐户访问评估密钥。".into()); }
        let data = slice::from_raw_parts(output.data, output.len as usize).to_vec();
        ptr::write_bytes(output.data, 0, output.len as usize);
        LocalFree(output.data.cast());
        Ok(data)
    }
}

// 2026-12-03：未实现本机凭据保护的平台允许无密钥服务和离线练习。
#[cfg(not(windows))]
// pub(super) fn transform(_input: &[u8], _protect: bool) -> Result<Vec<u8>, String> {
pub(super) fn transform_bound(_input: &[u8], _protect: bool, _context: &[u8]) -> Result<Vec<u8>, String> {
    Err("当前平台未接入发音评估密钥的本机安全存储。".into())
}
