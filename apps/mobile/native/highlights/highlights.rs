// Highlights on Windows: the C lexer, which the crate in windows/ compiles and links.
// Spec: Highlights.native.ts next to this file.

use crate::highlights_spec::*;
use bake_runtime::modules::ModuleError;

/// `native.Highlights`: @pierre/highlights compiled to C.
#[derive(Default)]
pub struct HighlightsModule;

impl HighlightsSpec for HighlightsModule {
    fn tokenize(&self, code: String, language: i64) -> Result<Option<Vec<i64>>, ModuleError> {
        let Ok(language) = u8::try_from(language) else { return Ok(None) };
        Ok(highlights_c::tokenize(&code, language)
            .map(|records| records.into_iter().map(i64::from).collect()))
    }
}
