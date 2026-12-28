declare module "*.css";

interface ImportMetaEnv {
  readonly BAKE_TARGET: "web" | "ios" | "android" | "mac" | "windows";
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
