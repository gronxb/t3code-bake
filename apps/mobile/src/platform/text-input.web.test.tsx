/** @jsxImportSource react */
import { act, createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { TextInputWrapper } from "./absent/paste-input";
import { useNativePaste } from "../lib/useNativePaste";
import { TextInput, type TextInputRef } from "./views";

it.each(["uncontrolled", "immediate blur", "rejected edit", "rejected without selection API"])(
  "reports the text at the end of editing (%s)",
  (mode) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const page = document.body.appendChild(document.createElement("div"));
    const root = createRoot(page);
    const ended = vi.fn();
    function Editor() {
      const [value, setValue] = useState("old");
      return (
        <TextInput
          multiline
          value={mode === "uncontrolled" ? undefined : value}
          defaultValue={mode === "uncontrolled" ? "old" : undefined}
          onChangeText={(text) => {
            if (mode === "immediate blur") {
              setValue(text);
              page.querySelector("textarea")!.blur();
            }
          }}
          onEndEditing={(event) => ended(event.nativeEvent.text)}
        />
      );
    }
    try {
      act(() => root.render(<Editor />));
      const field = page.querySelector("textarea")!;
      if (mode === "rejected without selection API") {
        Object.defineProperty(field, "setSelectionRange", { value: undefined });
      }
      act(() => field.focus());
      act(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        set.call(field, "new");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => field.blur());
      expect(ended.mock.calls).toEqual([[mode.startsWith("rejected") ? "old" : "new"]]);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

function Field(props: { readonly initial: string }) {
  const [value, setValue] = useState(props.initial);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  return (
    <>
      <TextInput
        multiline
        value={value}
        selection={selection}
        onChangeText={setValue}
        onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
      />
      <button
        onClick={() => {
          setValue("/model rest");
          setSelection({ start: 7, end: 7 });
        }}
      />
    </>
  );
}

const open = (initial: string) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  act(() => createRoot(page).render(<Field initial={initial} />));
  const field = page.querySelector("textarea")!;
  act(() => field.focus());
  const tell = () => act(() => void document.dispatchEvent(new Event("selectionchange")));
  // As a browser does it: the letter with its event first, the caret's report in a later task.
  const type = (letter: string) => {
    const at = field.selectionStart;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      set.call(field, field.value.slice(0, at) + letter + field.value.slice(at));
      field.setSelectionRange(at + 1, at + 1);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    tell();
  };
  return { page, field, tell, type };
};

it("keeps the first typed letter in place before the first selection report", () => {
  const { field, type } = open("");
  for (const letter of "Stop") type(letter);
  expect(field.value).toBe("Stop");
});

it("continues typing after a completion before the next selection report", () => {
  const { page, field, type } = open("");
  type("/");
  act(() => page.querySelector("button")!.click());
  type("h");
  type("i");
  expect(field.value).toBe("/model hirest");
});

it.each([true, false])("clears uncontrolled answers (selection API %s)", (selectionAPI) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const ref = createRef<TextInputRef>();
  const change = vi.fn();
  const ended = vi.fn();
  try {
    act(() =>
      root.render(
        <TextInput
          ref={ref}
          defaultValue="custom reply"
          onChangeText={change}
          onEndEditing={(event) => ended(event.nativeEvent.text)}
        />,
      ),
    );
    const field = page.querySelector("input")!;
    if (!selectionAPI) Object.defineProperty(field, "setSelectionRange", { value: undefined });
    act(() => field.focus());
    act(() => ref.current!.clear());
    expect(field.value).toBe("");
    act(() => field.blur());
    expect(ended.mock.calls).toEqual([[""]]);
    // The option that replaced this custom answer must not receive another edit.
    expect(change).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it.each([false, true])(
  "selects the expanded address once (interrupted focus %s)",
  async (interrupt) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const page = document.body.appendChild(document.createElement("div"));
    const root = createRoot(page);
    const url = "https://example.com/some/path";
    function Address() {
      const [text, setText] = useState("example.com");
      return (
        <TextInput
          value={text}
          selectTextOnFocus
          onFocus={() => {
            if (interrupt) {
              interrupt = false;
              page.querySelector("input")!.blur();
            } else setText(url);
          }}
          onChangeText={setText}
        />
      );
    }
    try {
      act(() => root.render(<Address />));
      const field = page.querySelector("input")!;
      if (interrupt) {
        await act(async () => field.focus());
        expect(document.activeElement).not.toBe(field);
      }
      await act(async () => field.focus());
      expect(field.value).toBe(url);
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, url.length]);
      act(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        set.call(field, "abc");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

it("selects again if a blur handler restores focus before the next render", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const ref = createRef<TextInputRef>();
  try {
    act(() =>
      root.render(
        <TextInput
          ref={ref}
          defaultValue="example.com"
          selectTextOnFocus
          onBlur={() => ref.current?.focus()}
        />,
      ),
    );
    const field = page.querySelector("input")!;
    act(() => field.focus());
    field.setSelectionRange(3, 3);
    act(() => field.blur());
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it("protects the first click selection from WebKit but leaves later clicks and drags alone", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  try {
    act(() => root.render(<TextInput defaultValue="example.com" selectTextOnFocus />));
    const field = page.querySelector("input")!;
    const mouse = (type: string) =>
      field.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    const click = (drag: boolean) => {
      mouse("mousedown");
      act(() => field.focus());
      if (drag) field.setSelectionRange(1, 4);
      // WebKit collapses the selection after an uncancelled mouseup.
      const defaultAllowed = mouse("mouseup");
      if (drag) expect(defaultAllowed).toBe(true);
      else if (defaultAllowed) field.setSelectionRange(3, 3);
      return [field.selectionStart, field.selectionEnd];
    };
    expect(click(false)).toEqual([0, field.value.length]);
    expect(click(false)).toEqual([3, 3]);
    act(() => field.blur());
    expect(click(true)).toEqual([1, 4]);
    act(() => field.blur());
    act(() => field.focus());
    expect(click(false)).toEqual([3, 3]);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  [true, true],
  [false, false],
  [true, false],
  [false, true],
])(
  "restores a draft range without stealing focus (multiline %s to %s)",
  (multiline, nextMultiline) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const page = document.body.appendChild(document.createElement("div"));
    const root = createRoot(page);
    const reported = vi.fn();
    const draw = (start: number, end: number, multiple = multiline) =>
      act(() =>
        root.render(
          <>
            <button>Other control</button>
            <TextInput
              multiline={multiple}
              value="hello world"
              selection={{ start, end }}
              onSelectionChange={reported}
            />
          </>,
        ),
      );
    try {
      draw(0, 0);
      const field = page.querySelector<HTMLInputElement | HTMLTextAreaElement>("textarea, input")!;
      const other = page.querySelector("button")!;
      act(() => other.focus());
      draw(6, 11);
      expect(document.activeElement).toBe(other);
      act(() => field.focus());
      expect([field.selectionStart, field.selectionEnd]).toEqual([6, 11]);
      act(() => void document.dispatchEvent(new Event("selectionchange")));
      act(() => other.focus());
      expect(reported).toHaveBeenCalledWith({ nativeEvent: { selection: { start: 6, end: 11 } } });
      draw(6, 11, nextMultiline);
      const replacement = page.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        "textarea, input",
      )!;
      expect(replacement === field).toBe(multiline === nextMultiline);
      expect(document.activeElement).toBe(other);
      act(() => replacement.focus());
      expect([replacement.selectionStart, replacement.selectionEnd]).toEqual([6, 11]);
      replacement.setRangeText("there");
      expect(replacement.value).toBe("hello there");
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

it("keeps the caret behind each typed letter", () => {
  const { field, tell, type } = open("");
  tell();
  for (const letter of "Stop me") type(letter);
  expect(field.value).toBe("Stop me");
  expect(field.selectionStart).toBe(7);
});

it("types in the middle of a text", () => {
  const { field, tell, type } = open("ab");
  field.setSelectionRange(1, 1);
  tell();
  for (const letter of "123") type(letter);
  expect(field.value).toBe("a123b");
});

it("puts the caret where the app wants it", () => {
  const { page, field, tell, type } = open("");
  tell();
  type("/");
  act(() => page.querySelector("button")!.click());
  expect(field.value).toBe("/model rest");
  expect(field.selectionStart).toBe(7);
});

it("keeps URL, one-time code and keyboard hints on the current browser field only", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  try {
    act(() =>
      root.render(
        <TextInput keyboardType="url" returnKeyType="go" autoComplete="off" spellCheck={false} />,
      ),
    );
    const field = page.querySelector("input")!;
    const hints = (element: Element) =>
      ["inputmode", "enterkeyhint", "autocomplete", "spellcheck"].map((key) =>
        element.getAttribute(key),
      );
    expect(hints(field)).toEqual(["url", "go", "off", "false"]);
    act(() =>
      root.render(
        <TextInput
          keyboardType="number-pad"
          returnKeyType="done"
          enterKeyHint="next"
          autoComplete="one-time-code"
          spellCheck
        />,
      ),
    );
    expect(hints(field)).toEqual(["numeric", "next", "one-time-code", "true"]);
    act(() => root.render(<TextInput />));
    expect(hints(field)).toEqual([null, null, null, null]);
    act(() => root.render(<TextInput keyboardType="decimal-pad" spellCheck={false} />));
    act(() => root.render(<TextInput multiline keyboardType="decimal-pad" spellCheck={false} />));
    expect(hints(page.querySelector("textarea")!)).toEqual(["decimal", null, null, "false"]);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it("continues to report selections after switching between an input and a textarea", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const changed = vi.fn();
  const ref = createRef<TextInputRef>();
  try {
    for (const multiline of [false, true, false]) {
      act(() =>
        root.render(
          <TextInput
            ref={ref}
            multiline={multiline}
            defaultValue="한🎉글"
            onSelectionChange={changed}
          />,
        ),
      );
      const field = page.querySelector("input, textarea") as HTMLInputElement | HTMLTextAreaElement;
      expect(ref.current?.isFocused()).toBe(false);
      act(() => field.focus());
      expect(ref.current?.isFocused()).toBe(true);
      changed.mockClear();
      field.setSelectionRange(1, 3);
      act(() => void document.dispatchEvent(new Event("selectionchange")));
      expect(changed.mock.calls).toEqual([[{ nativeEvent: { selection: { start: 1, end: 3 } } }]]);
    }
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  { keyCode: 13, isComposing: true },
  { keyCode: 229, isComposing: false },
])("does not submit the Enter that commits Korean input ($keyCode)", (ime) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const submit = vi.fn();
  try {
    act(() => root.render(<TextInput defaultValue="한글" onSubmitEditing={submit} />));
    const field = page.querySelector("input")!;
    act(() => field.focus());
    const enter = (keyCode: number, isComposing: boolean) => {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        keyCode,
        isComposing,
        bubbles: true,
        cancelable: true,
      });
      act(() => void field.dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(enter(ime.keyCode, ime.isComposing)).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    expect(enter(13, false)).toBe(true);
    expect(submit.mock.calls).toEqual([[{ nativeEvent: { text: "한글" } }]]);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  { multiline: false, behavior: undefined, blur: undefined, submits: true, blurs: true },
  { multiline: false, behavior: undefined, blur: false, submits: true, blurs: false },
  { multiline: false, behavior: "submit", blur: true, submits: true, blurs: false },
  { multiline: true, behavior: "newline", blur: true, submits: false, blurs: false },
  { multiline: true, behavior: undefined, blur: undefined, submits: false, blurs: false },
  { multiline: true, behavior: undefined, blur: true, submits: true, blurs: true },
  { multiline: true, behavior: "submit", blur: undefined, submits: true, blurs: false },
  { multiline: true, behavior: "blurAndSubmit", blur: false, submits: true, blurs: true },
] as const)(
  "handles Enter in multiline=$multiline with $behavior and blurOnSubmit=$blur",
  ({ multiline, behavior, blur, submits, blurs }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const page = document.body.appendChild(document.createElement("div"));
    const root = createRoot(page);
    const events: string[] = [];
    try {
      act(() =>
        root.render(
          <TextInput
            multiline={multiline}
            defaultValue="test"
            submitBehavior={behavior}
            blurOnSubmit={blur}
            onKeyDown={(event) => {
              if (event.shiftKey) event.preventDefault?.();
            }}
            onSubmitEditing={(event) => events.push("submit " + event.nativeEvent.text)}
            onEndEditing={(event) => events.push("end " + event.nativeEvent.text)}
          />,
        ),
      );
      const field = page.querySelector("input, textarea") as HTMLElement;
      act(() => field.focus());
      const enter = (shiftKey: boolean) => {
        const event = new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        act(() => void field.dispatchEvent(event));
        return event.defaultPrevented;
      };
      expect(enter(true)).toBe(true);
      expect(events).toEqual([]);
      expect(enter(false)).toBe(submits);
      expect(events).toEqual(blurs ? ["submit test", "end test"] : submits ? ["submit test"] : []);
      expect(document.activeElement === field).toBe(!blurs);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

it("routes large pastes with the live selection and preserves normal browser editing", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const received = vi.fn();
  function paste(field: HTMLTextAreaElement, text: string, files = 0) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        files: { length: files },
        getData: (type: string) => (type === "text/plain" ? text : ""),
      },
    });
    field.dispatchEvent(event);
    return event.defaultPrevented;
  }
  try {
    act(() =>
      root.render(<TextInput multiline value={"a\u{1f642}z"} onBrowserTextPaste={received} />),
    );
    const field = page.querySelector("textarea")!;
    field.setSelectionRange(1, 3);
    const text = "\uac00".repeat(10923);
    expect(paste(field, "a".repeat(32767))).toBe(false);
    expect(paste(field, text, 1)).toBe(false);
    expect(paste(field, text)).toBe(true);
    expect(received.mock.calls).toEqual([
      [{ value: "a\u{1f642}z", text, selection: { start: 1, end: 3 }, eventCount: 1 }],
    ]);
    act(() =>
      root.render(<TextInput multiline value={"a".repeat(120000)} onBrowserTextPaste={received} />),
    );
    field.setSelectionRange(2, 4);
    expect(paste(field, "ab")).toBe(false);
    expect(paste(field, "abc")).toBe(true);
    expect(received.mock.calls[1]?.[0]).toMatchObject({ text: "abc", eventCount: 2 });
    act(() =>
      root.render(<TextInput multiline readOnly value="locked" onBrowserTextPaste={received} />),
    );
    expect(paste(field, text)).toBe(false);
    act(() => root.render(<TextInput multiline value="plain" />));
    expect(paste(field, text)).toBe(false);
    expect(received).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it("hands clipboard images to the draft synchronously without inserting alternate text", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const images = vi.fn();
  const text = vi.fn();
  const png = new File(["pixels"], "screenshot.png", { type: "image/png" });
  const gif = new File(["animation"], "animation.gif", { type: "image/gif" });
  const paste = (files: File[]) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files, getData: () => "alternate" } });
    page.querySelector("textarea")!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    act(() =>
      root.render(<TextInput multiline onBrowserTextPaste={text} onBrowserImagePaste={images} />),
    );
    expect(paste([png, gif])).toBe(true);
    expect(images.mock.calls[0]?.[0][0]).toBe(png);
    expect(images.mock.calls[0]?.[0][1]).toBe(gif);
    expect(paste([png, new File(["unknown"], "memo.txt", { type: "text/plain" })])).toBe(false);
    act(() => root.render(<TextInput multiline readOnly onBrowserImagePaste={images} />));
    expect(paste([png])).toBe(false);
    expect(images).toHaveBeenCalledTimes(1);
    expect(text).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps a single paste listener across edits and uses the latest draft callback", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const calls: number[] = [];
  const render = (n: number) =>
    act(() =>
      root.render(
        <TextInput multiline value={String(n)} onBrowserImagePaste={() => calls.push(n)} />,
      ),
    );
  try {
    render(0);
    const field = page.querySelector("textarea")!;
    const added = vi.spyOn(field, "addEventListener");
    for (let n = 1; n <= 10; n++) render(n);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [new File(["gif"], "a.gif", { type: "image/gif" })] },
    });
    field.dispatchEvent(event);
    expect(calls).toEqual([10]);
    expect(added.mock.calls.filter(([type]) => type === "paste")).toHaveLength(0);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])(
  "passes pasted images through an attachment wrapper (multiline %s)",
  (multiline) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const page = document.body.appendChild(document.createElement("div"));
    const root = createRoot(page);
    const attach = vi.fn();
    const direct = vi.fn();
    const png = new File(["pixels"], "answer.png", { type: "image/png" });
    function Answer({ override = false, disabled = false, canAttach = true }) {
      const paste = useNativePaste(attach);
      return (
        <TextInputWrapper canAttach={canAttach} onPaste={paste}>
          <TextInput
            multiline={multiline}
            editable={!disabled}
            onBrowserImagePaste={override ? direct : undefined}
          />
        </TextInputWrapper>
      );
    }
    const paste = (files: File[]) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { files, getData: () => "text" } });
      page.querySelector("input,textarea")!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    try {
      act(() => root.render(<Answer canAttach={false} />));
      expect(paste([png])).toBe(false);
      expect(attach).not.toHaveBeenCalled();
      act(() => root.render(<Answer />));
      expect(paste([])).toBe(false);
      expect(paste([png])).toBe(true);
      expect(attach.mock.calls[0]?.[0][0]).toBe(png);
      act(() => root.render(<Answer override />));
      expect(paste([png])).toBe(true);
      expect(direct).toHaveBeenCalledTimes(1);
      act(() => root.render(<Answer disabled />));
      expect(paste([png])).toBe(false);
      expect(attach).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

it("takes mixed document clipboard batches only when file attachments are available", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const receive = vi.fn();
  const files = [
    new File(["pixels"], "shot.png", { type: "image/png" }),
    new File(["abc"], "notes.txt", { type: "text/plain" }),
  ];
  const draw = (allowBrowserFilePaste: boolean) =>
    act(() =>
      root.render(
        <TextInput
          multiline
          allowBrowserFilePaste={allowBrowserFilePaste}
          onBrowserImagePaste={receive}
        />,
      ),
    );
  const paste = (batch: File[]) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: batch, getData: () => "alternate" },
    });
    page.querySelector("textarea")!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    draw(false);
    expect(paste(files)).toBe(false);
    draw(true);
    expect(paste(files)).toBe(true);
    expect(receive.mock.calls[0]?.[0][0]).toBe(files[0]);
    expect(receive.mock.calls[0]?.[0][1]).toBe(files[1]);
    expect(paste([new File(["unsupported"], "file.tiff", { type: "image/tiff" })])).toBe(false);
    draw(false);
    expect(paste(files)).toBe(false);
    expect(receive).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});

it("reads files from clipboard items only when the file list is empty", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const receive = vi.fn();
  const png = new File(["pixels"], "shot.png", { type: "image/png" });
  const doc = new File(["abc"], "memo.txt", { type: "text/plain" });
  const read = vi.fn(() => png);
  const paste = (files: File[], extra: File | null) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const items = [
      { kind: "string", type: "text/plain" },
      { kind: "file", getAsFile: read },
      { kind: "file", getAsFile: () => extra },
    ];
    Object.defineProperty(event, "clipboardData", {
      value: { files, items, getData: () => "alternate" },
    });
    page.querySelector("textarea")!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    act(() =>
      root.render(<TextInput multiline allowBrowserFilePaste onBrowserImagePaste={receive} />),
    );
    expect(paste([png], doc)).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(receive.mock.calls[0]?.[0]).toHaveLength(1);
    expect(paste([], null)).toBe(false);
    expect(paste([], doc)).toBe(true);
    expect(receive).toHaveBeenCalledTimes(2);
    expect(receive.mock.calls[1]?.[0][0]).toBe(png);
    expect(receive.mock.calls[1]?.[0][1]).toBe(doc);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});
