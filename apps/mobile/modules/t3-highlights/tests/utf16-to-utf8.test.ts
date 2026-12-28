/// <reference types="node" />
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { it } from "vite-plus/test";

// The converter is C++, so its test compiles and runs on the host.
it("transcodes UTF-16 the way jsi::String::utf8 does", () => {
  if (HostProcess.Platform.defaultValue() === "win32" && process.env.VCToolsInstallDir) {
    using output = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "t3-utf8-"));
    const cpp = NodeURL.fileURLToPath(new URL("../cpp", import.meta.url));
    const executable = NodePath.join(output.path, "utf16-to-utf8.exe");
    NodeChildProcess.execFileSync(
      "cl.exe",
      [
        "/nologo",
        "/MP2",
        "/EHsc",
        "/std:c++20",
        "/O2",
        "/W4",
        "/utf-8",
        "/I" + cpp,
        NodePath.join(cpp, "Utf16ToUtf8.cpp"),
        NodeURL.fileURLToPath(new URL("./utf16-to-utf8.cpp", import.meta.url)),
        "/Fe:" + executable,
      ],
      { cwd: output.path },
    );
    NodeChildProcess.execFileSync(executable, [], { cwd: output.path });
    return;
  }
  NodeChildProcess.execFileSync("bash", ["./run.sh"], {
    cwd: NodeURL.fileURLToPath(new URL(".", import.meta.url)),
    stdio: "pipe",
  });
});
