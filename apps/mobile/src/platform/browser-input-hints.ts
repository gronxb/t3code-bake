/** Keep the field a text input so that browser selections remain available. */
function inputMode(keyboardType: string | undefined) {
  switch (keyboardType) {
    case "url":
      return "url";
    case "number-pad":
      return "numeric";
    case "decimal-pad":
      return "decimal";
    default:
      return undefined;
  }
}

function returnHint(returnKey: string | undefined) {
  switch (returnKey) {
    case "done":
    case "go":
    case "next":
    case "previous":
    case "search":
    case "send":
    case "enter":
      return returnKey;
    default:
      return undefined;
  }
}

function setHint(element: Element, key: string, value: string | boolean | undefined) {
  if (value === undefined) element.removeAttribute(key);
  else element.setAttribute(key, String(value));
}

/** The host primitive consumes keyboardType and returnKeyType only on native platforms. */
export function applyBrowserInputHints(
  field: HTMLInputElement | HTMLTextAreaElement,
  hints: {
    readonly keyboardType?: string;
    readonly returnKeyType?: string;
    readonly enterKeyHint?: string;
    readonly autoComplete?: string;
    readonly spellCheck?: boolean;
  },
) {
  setHint(field, "inputmode", inputMode(hints.keyboardType));
  setHint(field, "enterkeyhint", hints.enterKeyHint ?? returnHint(hints.returnKeyType));
  setHint(field, "autocomplete", hints.autoComplete);
  setHint(field, "spellcheck", hints.spellCheck);
}
