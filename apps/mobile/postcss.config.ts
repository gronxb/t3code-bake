import tailwindcss from "@tailwindcss/postcss";

/** One rem of this app is 14 px, as upstream sets it for its native styles. */
const REM = 14;

export default {
  plugins: [
    tailwindcss(),
    {
      postcssPlugin: "app-rem",
      Declaration(declaration: { value: string }) {
        if (!declaration.value.includes("rem")) return;
        declaration.value = declaration.value.replace(
          /(-?[\d.]+)rem\b/g,
          (_whole, value: string) => `${Number((Number(value) * REM).toFixed(3))}px`,
        );
      },
      Rule(rule: { selector: string; remove: () => void }) {
        if (!rule.selector.includes(":host")) return;
        const kept = rule.selector.split(",").filter((part) => part.trim() !== ":host");
        if (kept.length === 0) rule.remove();
        else rule.selector = kept.join(",");
      },
    },
  ],
};
