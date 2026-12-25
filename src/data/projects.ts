export interface Project {
  id: string;
  name: string;
  tagline: string;
  description: string;
  url: string;
  repo?: string;
  /** The project's packages on npmjs.com, main package first; left out when nothing is published */
  npm?: readonly string[];
  status: "live" | "preview";
}

/** "@n-uf/motion" -> "https://www.npmjs.com/package/@n-uf/motion" (the form the project sites use) */
export function npmUrl(packageName: string): string {
  return `https://www.npmjs.com/package/${packageName}`;
}

export const studioName: string = "n-uf";

// How people spell the name when they search for it: the wordmark reads "nuf"
// (Search Console shows "nuf", "nauf" and "n u f" queries).
export const studioAlternateNames: readonly string[] = ["nuf", "n uf"];

// The Organization node's id; harbuz, kavun, dynia and doodl point to the same id.
export const studioId: string = "https://n-uf.com/#org";

export const studioSummary: string =
  "Utilities for fun and for professional work. Open source, or nearly — source on GitHub, licence stated per project.";

export const siteUrl: string = "https://n-uf.com";

export const githubOrgUrl: string = "https://github.com/n-uf";

export const projects: readonly Project[] = [
  {
    id: "hypr-tiling",
    name: "hypr-tiling",
    tagline:
      "React tiling layout library: split and resize panes, tab groups, multiple workspaces, serialisable layouts.",
    description:
      "Keyboard commands. Licence: PolyForm Perimeter 1.0.1.",
    url: "https://hypr-tiling.n-uf.com",
    repo: "https://github.com/n-uf/hypr-tiling",
    npm: ["@n-uf/hypr-tiling"],
    status: "live",
  },
  {
    id: "motion",
    name: "motion",
    tagline:
      "Three TypeScript packages for app windows: @n-uf/motion moves them without overshoot, @n-uf/placement does the layout math, @n-uf/docking turns it into a window kit.",
    description:
      "Packages: @n-uf/motion, @n-uf/placement, @n-uf/docking. Licence: PolyForm Perimeter 1.0.1.",
    url: "https://motion.n-uf.com",
    repo: "https://github.com/n-uf/motion",
    npm: ["@n-uf/motion", "@n-uf/placement", "@n-uf/docking"],
    status: "live",
  },
  {
    id: "doodl",
    name: "DOODL",
    tagline:
      "Canvas drawing and annotation library for the web: freehand, shapes, text markup, PDF pages.",
    description:
      "Packages: @n-uf/doodl, @n-uf/doodl-react, @n-uf/doodl-react-pdf, @n-uf/doodl-go. JSON export. Licence: PolyForm Perimeter 1.0.1.",
    url: "https://doodl.n-uf.com",
    repo: "https://github.com/n-uf/doodl",
    npm: ["@n-uf/doodl"],
    status: "live",
  },
  {
    id: "doodl-notes",
    name: "doodl-notes",
    tagline:
      "Website annotation tool you embed with one script tag: draw on the live page, the mark is the note, copy the notes for your AI coding agent.",
    description:
      "Notes stay in the browser. Not on npm yet: build it from source. Licence: PolyForm Perimeter 1.0.1.",
    url: "https://doodl-notes.n-uf.com",
    repo: "https://github.com/n-uf/doodl",
    status: "live",
  },
  {
    id: "phone-sim",
    name: "phone-sim",
    tagline:
      "CSS phone frame for a live web page on the desktop, in 2D or 3D, with the mouse as the finger.",
    description:
      "For HTML, React, Vue, Svelte and Astro. No dependencies. Licence: MIT.",
    url: "https://phone-sim.n-uf.com",
    repo: "https://github.com/n-uf/phone-sim",
    npm: ["@n-uf/phone-sim"],
    status: "live",
  },
  {
    id: "debugsy",
    name: "debugsy",
    tagline:
      "In-process React debugging panel: logs renders, effects, state, and fetch.",
    description:
      "Records re-render causes from dependency and prop changes. Licence: PolyForm Perimeter 1.0.1.",
    url: "https://debugsy.n-uf.com",
    repo: "https://github.com/n-uf/debugsy",
    npm: ["@n-uf/debugsy"],
    status: "live",
  },
  {
    id: "papyrus",
    name: "papyrus",
    tagline:
      "Documents engine: write documents in HTML or React on A4 or Letter sheets and print them to PDF.",
    description:
      "Packages: @n-uf/papyrus, @n-uf/papyrus-react. Every PDF is checked against the expected page count. Licence: PolyForm Perimeter 1.0.1.",
    url: "https://n-uf.com/papyrus",
    repo: "https://github.com/n-uf/papyrus",
    npm: ["@n-uf/papyrus", "@n-uf/papyrus-react"],
    status: "live",
  },
  {
    id: "cl_audit",
    name: "cl_audit",
    tagline:
      "macOS app for several Claude accounts: a separate Claude desktop app per account, usage limits in the Dock, a usage dashboard.",
    description:
      "Limits read directly from Anthropic; usage history from the Claude Code session logs on the Mac. Licence: PolyForm Perimeter 1.0.1. Not affiliated with Anthropic.",
    url: "https://cl-audit.n-uf.com",
    repo: "https://github.com/n-uf/cl_audit",
    status: "live",
  },
  {
    id: "cl_quick",
    name: "cl_quick",
    tagline:
      "macOS menu bar app: a floating Claude quick chat on ⌥Space over any app, answered by your own Claude Code.",
    description:
      "Quick chats are incognito: nothing is saved on the Mac; messages still go to Anthropic. First release not out yet. Licence: PolyForm Perimeter 1.0.1. Not affiliated with Anthropic.",
    url: "https://cl-quick.n-uf.com",
    repo: "https://github.com/n-uf/cl_quick",
    status: "live",
  },
  {
    id: "harbuz",
    name: "harbuz",
    tagline:
      "React UI kit: composable primitives, blocks and shells (dossier, terminal, explorers) with a CSS-variable theme system.",
    description:
      "The site is one HarbuzDossier: page through it, switch themes, draw on the pages with DOODL tools. Source not public yet.",
    url: "https://harbuz.n-uf.com",
    status: "live",
  },
  {
    id: "kavun",
    name: "kavun",
    tagline:
      "React UI kit in a panel language: engraved monospace chrome, caution pink and LED cyan. A file explorer and a document dossier.",
    description:
      "Five themes, fit-to-page, several documents open side by side. Source not public yet.",
    url: "https://kavun.n-uf.com",
    status: "live",
  },
  {
    id: "dynia",
    name: "dynia",
    tagline:
      "React UI kit in the pdfized.com look, with a PDF dossier whose every part moves.",
    description:
      "Control blocks dock in the title, top, bottom and side bars, the thumbnail rail or a card, or float; the rail and cards move and resize. Source not public yet.",
    url: "https://dynia.n-uf.com",
    status: "live",
  },
  {
    id: "machine-transfer",
    name: "machine-transfer",
    tagline:
      "Claude Code skill: move a multi-session workspace to a new Mac by fresh restarts, one sidebar section at a time.",
    description:
      "Handoff notes, branch-head checks, sealed archives over GitHub or Syncthing. Open source, MIT licence.",
    url: "https://n-uf.com/claude-machine-transfer",
    repo: "https://github.com/n-uf/claude-machine-transfer",
    status: "live",
  },
];

export function listedProjects(): readonly Project[] {
  return projects.filter(
    (project: Project): boolean => project.status !== "preview",
  );
}
