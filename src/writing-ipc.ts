// What the window asks about an application's CV and letter: the draft kept in the data file, the
// person's AI writing it, their photo and the PDF files.
import { app, type BrowserWindow, dialog, ipcMain, type WebContents } from "electron";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AiHost } from "./ai/host.ts";
import { type AiId, type Trouble } from "./ai/types.ts";
import { said, today } from "./applications-ipc.ts";
import { LookingOnlyError, type Store, type Value } from "./data/store.ts";
import { readCities, whereIs } from "./jobs/places.ts";
import { pdfPages } from "./profile/pdf.ts";
import type { Profile } from "./profile/profile.ts";
import { type Application, applications } from "./shared/applications.ts";
import { rulesFor } from "./shared/chat.ts";
import { LETTER_PAPER } from "./shared/customs.ts";
import { guessLanguage } from "./shared/document-words.ts";
import type { Fact } from "./shared/facts.ts";
import type { Settings } from "./shared/settings.ts";
import { cvHtml, type Draft, fresh, letterHtml, pagesWanted, unfinished, type Which } from "./shared/writing.ts";
import { printPdf } from "./writing/print.ts";
import { writeJob, written } from "./writing/request.ts";

export type Writing = {
  job: { id: string; company: string; title: string; ad: boolean };
  draft: Draft;
  facts: Fact[];
  /** The photo as an address the page can show, or `null`. */
  photo: string | null;
  ai: AiId | null;
};

export type WritingReply = {
  writing: Writing | null;
  error?: string;
  trouble?: { ai: AiId | null; trouble: Trouble };
  /** A PDF that was saved, and how many pages it came to. */
  saved?: { which: Which; pages: number; wanted: number; to: "file" | "application" };
};

const MOST_PHOTO = 20 * 1024 * 1024;

/**
 * The picture as a JPEG large enough to print sharp and small enough for every backup. Drawn in the page:
 * a phone notes a portrait's rotation in the file, which Chromium follows and Electron's nativeImage drops.
 */
function smallJpeg(page: WebContents, file: Buffer): Promise<Uint8Array | null> {
  return page.executeJavaScript(`(async () => {
    const bytes = Uint8Array.from(atob("${file.toString("base64")}"), (mark) => mark.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes])).catch(() => null);
    if (!image) return null;
    const scale = Math.min(1, 800 / image.height);
    const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
    const draw = canvas.getContext("2d");
    // A JPEG holds no transparency.
    draw.fillStyle = "#fff";
    draw.fillRect(0, 0, canvas.width, canvas.height);
    draw.imageSmoothingQuality = "high";
    draw.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.88 });
    return new Uint8Array(await jpeg.arrayBuffer());
  })()`) as Promise<Uint8Array | null>;
}

export function openWriting(options: {
  store: () => Store | undefined;
  settings: () => Settings;
  windows: () => BrowserWindow[];
  ai: () => AiHost;
  profile: Profile;
}): void {
  const t = () => said(options.settings()).t;
  const open = () => {
    const store = options.store();
    if (!store) throw new Error(t()("error.noData"));
    return store;
  };
  const jobOf = (id: unknown): Application => {
    const job = applications(open().list(undefined, "data")).find((one) => one.id === id);
    if (!job) throw new Error(t()("error.changed"));
    return job;
  };
  const chosen = (): AiId | null => {
    const ai = options.ai();
    const main = ai.unreadable().length ? null : ai.choice().main;
    return main === "none" ? null : main;
  };

  let cities: ReturnType<typeof readCities> | null = null;
  function countryOf(place: string): string {
    cities ??= readCities(readFileSync(join(app.getAppPath(), "data", "places.txt"), "utf8"));
    const { countries } = whereIs(place, cities);
    return countries.length === 1 ? countries[0]! : "";
  }

  const record = (job: string) => open().list("draft").find((one) => one.fields.job === job);
  function draftOf(job: Application, facts: Fact[]): Draft {
    const kept = record(job.id)?.fields.content as unknown as Draft | undefined;
    return kept ?? fresh(facts, job, guessLanguage(job.ad || job.title), countryOf(job.place));
  }
  function keep(job: string, draft: Draft): void {
    const content = draft as unknown as Value;
    const found = record(job);
    if (found) open().set(found.id, { content });
    else open().add("draft", { job, content });
  }

  const photo = () => open().list("photo").at(-1);
  function photoAddress(): string | null {
    const data = photo()?.fields.data;
    return data instanceof Uint8Array ? `data:image/jpeg;base64,${Buffer.from(data).toString("base64")}` : null;
  }
  const dropPhotos = () => open().list("photo", "data").forEach((one) => open().remove(one.id));

  function view(id: unknown): Writing {
    const job = jobOf(id);
    const facts = options.profile.view().facts;
    return {
      job: { id: job.id, company: job.company, title: job.title, ad: job.ad.trim() !== "" },
      draft: draftOf(job, facts),
      facts,
      photo: photoAddress(),
      ai: chosen(),
    };
  }

  type Given = Record<string, unknown>;
  const actions: Record<string, (o: Given, reply: WritingReply) => void | Promise<void>> = {
    open: () => {},
    save: (o) => {
      const draft = o.draft as Draft | undefined;
      if (draft && Array.isArray(draft.duties) && Array.isArray(draft.letter?.paragraphs)) keep(jobOf(o.job).id, draft);
    },
    write: async (o, reply) => {
      const job = jobOf(o.job);
      const ai = chosen();
      if (!ai) return;
      const facts = options.profile.view().facts;
      const draft = draftOf(job, facts);
      const words = typeof o.reply === "string" ? o.reply.trim().slice(0, 2000) : undefined;
      const rules = rulesFor(open().list("rule"));
      if (rules.shutsOut(job.company)) throw new Error(t()("write.never"));
      const request = writeJob({ facts, job, draft, ui: said(options.settings()).tag, rules: rules.lines, reply: words || undefined });
      const answered = await options.ai().run(request, ai);
      if (!answered.ok) {
        reply.trouble = { ai: answered.ai, trouble: answered.trouble };
        return;
      }
      const kept = record(job.id) !== undefined;
      keep(job.id, written(answered.data, { facts, job, draft: draftOf(job, facts), ai, reply: words || undefined, kept }));
    },
    photo: async () => {
      const [window] = options.windows();
      const picked = await dialog.showOpenDialog(window!, { properties: ["openFile"], filters: [{ name: "jpg, png", extensions: ["jpg", "jpeg", "png"] }] });
      const path = picked.filePaths[0];
      if (picked.canceled || !path) return;
      if (statSync(path).size > MOST_PHOTO) throw new Error(t()("error.tooBig"));
      const jpeg = await smallJpeg(window!.webContents, readFileSync(path));
      if (!jpeg) throw new Error(t()("write.photoUnread"));
      const data = Buffer.from(jpeg);
      dropPhotos();
      open().add("photo", { data, size: data.length });
    },
    noPhoto: () => dropPhotos(),
    pdf: async (o, reply) => {
      const job = jobOf(o.job);
      const which: Which = o.which === "letter" ? "letter" : "cv";
      const to = o.to === "application" ? "application" : "file";
      const facts = options.profile.view().facts;
      const draft = draftOf(job, facts);
      if (unfinished(draft, which, facts).length) throw new Error(t()("write.unfinishedCannot"));
      const name = [which === "cv" ? "CV" : t()("write.letter"), facts.find((fact) => fact.type === "name")?.text, job.company]
        .filter(Boolean).join(" - ").replace(/[<>:"/\\|?*\u0000-\u001F]+/g, " ").slice(0, 120).trim() + ".pdf";
      let path = "";
      if (to === "file") {
        const [window] = options.windows();
        const picked = await dialog.showSaveDialog(window!, { defaultPath: name, filters: [{ name: "PDF", extensions: ["pdf"] }] });
        if (picked.canceled || !picked.filePath) return;
        path = picked.filePath;
      }
      const body = which === "cv" ? cvHtml(draft, facts, photoAddress()) : letterHtml(draft, facts);
      const sheet = { body, language: draft.language, letterPaper: LETTER_PAPER.has(draft.country) };
      const wanted = which === "cv" ? pagesWanted(draft) : 1;
      const cmaps = join(import.meta.dirname, "profile", "cmaps");
      const print = async (compact: boolean) => {
        const pdf = await printPdf(join(import.meta.dirname, "ui"), { ...sheet, compact });
        return { pdf, pages: await pdfPages(pdf, cmaps) };
      };
      let result = await print(false);
      // Too long for the custom: tried once more with tighter spacing before the person is told.
      if (result.pages > wanted) {
        const tight = await print(true);
        if (tight.pages < result.pages) result = tight;
      }
      if (to === "file") writeFileSync(path, result.pdf);
      else open().add("document", { job: job.id, name, size: result.pdf.length, data: result.pdf, added: today() });
      reply.saved = { which, pages: result.pages, wanted, to };
    },
  };

  let writing = false;
  ipcMain.handle("writing", async (event, name: unknown, value: unknown): Promise<WritingReply> => {
    // Only plyst's own page is ever loaded; nothing else may reach the data.
    if (!options.windows().some((window) => window.webContents === event.sender)) throw new Error("Not allowed");
    const o = (value ?? {}) as Given;
    const reply: WritingReply = { writing: null };
    const failed = (caught: unknown) =>
      caught instanceof LookingOnlyError ? t()("error.looking") : caught instanceof Error ? caught.message : String(caught);
    try {
      const action = Object.hasOwn(actions, String(name)) ? actions[String(name)] : undefined;
      // One letter is written at a time: a second request would spend the person's plan twice.
      if (name !== "write") await action?.(o, reply);
      else if (!writing) {
        writing = true;
        try {
          await action!(o, reply);
        } finally {
          writing = false;
        }
      }
    } catch (caught) {
      reply.error = failed(caught);
    }
    try {
      reply.writing = view(o.job);
    } catch (caught) {
      reply.error ??= failed(caught);
    }
    return reply;
  });
}
