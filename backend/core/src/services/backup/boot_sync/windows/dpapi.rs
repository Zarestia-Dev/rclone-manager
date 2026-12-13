use std::{io, ptr, slice};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

pub(super) fn protect(value: &[u8]) -> io::Result<Vec<u8>> {
    transform(value, true)
}

pub(super) fn unprotect(value: &[u8]) -> io::Result<Vec<u8>> {
    transform(value, false)
}

fn transform(value: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
    let cb_data = value.len().try_into().map_err(io::Error::other)?;
    let input = CRYPT_INTEGER_BLOB {
        cbData: cb_data,
        pbData: value.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // Both calls read the input and allocate the output with LocalAlloc.
    let result = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if result == 0 {
        return Err(io::Error::last_os_error());
    }
    if output.pbData.is_null() || output.cbData == 0 {
        return Err(io::Error::other("Empty Windows DPAPI response"));
    }
    // The returned allocation is private to this process until it is freed.
    let bytes = unsafe {
        let allocation = slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let bytes = allocation.to_vec();
        allocation.fill(0);
        LocalFree(output.pbData.cast());
        bytes
    };
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_can_decrypt_a_secret_protected_for_the_current_user() {
        let plain = b"synthetic config credential";
        let sealed = protect(plain).unwrap();
        assert_ne!(sealed, plain);
        assert_eq!(unprotect(&sealed).unwrap(), plain);
        assert!(unprotect(b"invalid").is_err());
    }
}
