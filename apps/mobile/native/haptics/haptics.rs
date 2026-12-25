// Haptics on Windows: a PC has nothing that vibrates, so each call does nothing. This is the app's
// own file. Engine gap (#1170): the spec says `unsupported: 'noop'`, but the build still stops for a
// target without a file as soon as a package calls `invoke()` with a name it only knows at run time.

use crate::haptics_spec::*;
use bake_runtime::modules::ModuleError;

#[derive(Default)]
pub struct HapticsModule;

impl HapticsSpec for HapticsModule {
    fn impact(&self, _style: Option<ImpactStyle>) -> Result<(), ModuleError> {
        Ok(())
    }

    fn notification(&self, _type: Option<NotificationType>) -> Result<(), ModuleError> {
        Ok(())
    }

    fn selection(&self) -> Result<(), ModuleError> {
        Ok(())
    }
}
