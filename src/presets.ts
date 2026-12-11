export interface Preset {
  name: string;
  description: string;
  /** Whether the agent may edit dependency manifests and lockfiles (package.json, go.mod, ...). */
  allowManifests: boolean;
  /** Extra folders the agent may write, if they exist (besides detected source and test folders). */
  extraWriteDirs: string[];
  deny_paths: string[];
  deny_commands: string[];
  network: boolean;
}

const SECRETS = [".env", ".env.*", "**/*.pem", "**/*.key", "**/secrets/**"];
const BASE_COMMANDS = ["rm -rf *", "git push *", "sudo *"];

export const PRESETS: Record<string, Preset> = {
  standard: {
    name: "standard",
    description: "Sensible default: code and tests only, no secrets, no pushing, network allowed.",
    allowManifests: false,
    extraWriteDirs: [],
    deny_paths: [...SECRETS, ".github/workflows/**"],
    deny_commands: [...BASE_COMMANDS],
    network: true,
  },
  "web-app": {
    name: "web-app",
    description: "Frontend or full-stack app: also public/static assets and dependency changes.",
    allowManifests: true,
    extraWriteDirs: ["public", "static", "assets", "styles"],
    deny_paths: [...SECRETS, ".github/workflows/**"],
    deny_commands: [...BASE_COMMANDS],
    network: true,
  },
  strict: {
    name: "strict",
    description: "Untrusted input or sensitive code: no network, no installs, no git history changes.",
    allowManifests: false,
    extraWriteDirs: [],
    deny_paths: [...SECRETS, "**/*.p12", "**/id_rsa*", ".github/**", ".git/**"],
    deny_commands: [
      ...BASE_COMMANDS,
      "rm *",
      "chmod *",
      "git remote *",
      "git reset --hard*",
      "npm install *",
      "pnpm add *",
      "yarn add *",
      "pip install *",
    ],
    network: false,
  },
};

export const DEFAULT_PRESET = "standard";
