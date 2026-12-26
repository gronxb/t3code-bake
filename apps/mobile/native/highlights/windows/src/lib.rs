//! @pierre/highlights compiled to C (modules/t3-highlights).

use std::sync::Mutex;

unsafe extern "C" {
    fn t3_highlights_tokenize(source: *const u8, length: usize, language: u8, records: *mut *const u32) -> i64;
}

/// The lexer's memory is global, and the records stay in it until the next call.
static LEXER: Mutex<()> = Mutex::new(());

/// Pairs of (end in UTF-16 units, token id); the id `u32::MAX` ends a line. None when the lexer
/// could not run.
pub fn tokenize(source: &str, language: u8) -> Option<Vec<u32>> {
    let _one_at_a_time = LEXER.lock().unwrap_or_else(|e| e.into_inner());
    let mut records = std::ptr::null();
    // SAFETY: the lexer reads `source.len()` bytes and gives `count` records that stay valid while
    // the lock is held.
    unsafe {
        let count = t3_highlights_tokenize(source.as_ptr(), source.len(), language, &mut records);
        let count = usize::try_from(count).ok()?;
        if records.is_null() || count == 0 {
            return Some(Vec::new());
        }
        Some(std::slice::from_raw_parts(records, count).to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::tokenize;

    #[test]
    fn tokens_cover_the_code_and_lines_end() {
        let records = tokenize("é\nb", 1).unwrap();
        let ends: Vec<_> = records.chunks(2).filter(|r| r[1] == u32::MAX).map(|r| r[0]).collect();
        assert_eq!(ends, [2]);
        assert_eq!(records[records.len() - 2], 3);
    }
}
