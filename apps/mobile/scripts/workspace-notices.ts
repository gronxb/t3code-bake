import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

interface Manifest {
  readonly name: string;
  readonly version?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

const read = (directory: string): Manifest =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(directory, "package.json"), "utf8"));

/**
 * The packages of this repository that the app uses, also through each other. They have no licence
 * file of their own: the one at the root is theirs.
 */
export function workspaceNotices(app: string) {
  const packages = NodePath.join(app, "../../packages");
  const own = new Map(
    NodeFS.readdirSync(packages)
      .map((name) => NodePath.join(packages, name))
      .filter((directory) => NodeFS.existsSync(NodePath.join(directory, "package.json")))
      .map((directory) => read(directory))
      .map((manifest) => [manifest.name, manifest]),
  );
  const used = new Set<Manifest>();
  const visit = ({ dependencies = {} }: Manifest) => {
    for (const name of Object.keys(dependencies)) {
      const manifest = own.get(name);
      if (manifest === undefined || used.has(manifest)) continue;
      used.add(manifest);
      visit(manifest);
    }
  };
  visit(read(app));
  return [...used].map(({ name, version }) => ({
    name,
    license: "MIT",
    file: "../../LICENSE",
    url: "https://github.com/pingdotgg/t3code",
    ...(version === undefined ? {} : { version }),
  }));
}
