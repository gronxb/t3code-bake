declare module "*.css";

interface ImportMeta {
  readonly env: { readonly BAKE_TARGET: "web" | "ios" | "android" | "mac" | "windows" };
}
