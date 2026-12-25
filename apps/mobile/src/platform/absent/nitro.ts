/** Upstream's compiled syntax highlighter. Without it code is drawn in one color, as upstream does. */
export const NitroModules = {
  hasHybridObject: (_name: string): boolean => false,
  createHybridObject: <Module>(name: string): Module => {
    throw new Error(`${name} is not in this version.`);
  },
};
