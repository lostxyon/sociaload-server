
// Standalone shims: this package runs on plain Node (Render free tier),
// outside Muse. defineAction/z were Muse space SDK helpers; here the
// action config is used as-is and validation is done in the handlers.
const defineAction = (cfg: any) => cfg;
const makeZ = (): any => new Proxy(function () {}, { get: () => makeZ(), apply: () => makeZ() });
const z: any = makeZ();
type Ctx = any;
// SociaLoad Server actions.
//
// The whole point of this artifact: link resolution and file download run
// HERE, on the server — not in the browser. The old static site
// (sociaload.my.id on GitHub Pages) had to fetch through public CORS
// proxies, and Instagram blocked that path, so Reels could not be
// downloaded from the web at all. These actions port that site's resolver
// chain to direct server-side fetches:
//
//   TikTok    : tikwm API -> Cobalt instances -> oEmbed metadata
//   Instagram : Cobalt instances -> VKrDownloader -> ddinstagram /
//               kkinstagram / vxinstagram embed mirrors -> Instagram's own
//               embed page (og:/embedded-JSON media tags parsed server-side)
//   YouTube / Facebook / Pinterest / X / TeraBox:
//               Cobalt instances -> VKrDownloader -> oEmbed/noembed metadata
//
// Only public posts are resolvable; nothing here logs in anywhere. When
// every source fails, analyzeLink returns media=null and the UI says so
// honestly instead of faking a result.


/* ------------------------------------------------------------------ */
/* Platform detection (ported from the static site)                    */
/* ------------------------------------------------------------------ */

type PlatformId = "tiktok" | "instagram" | "youtube" | "facebook" | "pinterest" | "x" | "terabox";

const PLATFORMS: { id: PlatformId; name: string; hosts: string[] }[] = [
  { id: "tiktok", name: "TikTok", hosts: ["tiktok.com"] },
  { id: "instagram", name: "Instagram", hosts: ["instagram.com", "instagr.am"] },
  { id: "youtube", name: "YouTube", hosts: ["youtube.com", "youtu.be"] },
  { id: "facebook", name: "Facebook", hosts: ["facebook.com", "fb.watch", "fb.com"] },
  { id: "pinterest", name: "Pinterest", hosts: ["pinterest.com", "pin.it"] },
  { id: "x", name: "X", hosts: ["x.com", "twitter.com"] },
  {
    id: "terabox",
    name: "TeraBox",
    hosts: ["terabox.com", "1024terabox.com", "mirrobox.com", "nephobox.com", "freemb.com", "teraboxapp.com"],
  },
];

function detectPlatform(hostname: string) {
  const host = hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  for (const p of PLATFORMS) {
    for (const h of p.hosts) {
      if (host === h || host.endsWith("." + h)) return p;
    }
  }
  return null;
}

interface PostInfo {
  title: string;
  meta: string;
  id: string;
  user: string;
  kind: string;
  code: string;
}

function parseInfo(platformId: PlatformId, u: URL): PostInfo {
  const path = u.pathname;
  const info: PostInfo = { title: "", meta: "", id: "", user: "", kind: "", code: "" };
  try {
    if (platformId === "tiktok") {
      const m = path.match(/\/@([^/]+)\/video\/(\d+)/);
      if (m) {
        info.title = "@" + (m[1] ?? "");
        info.meta = "ID: " + (m[2] ?? "");
        info.id = m[2] ?? "";
        info.user = m[1] ?? "";
      } else info.title = "TikTok";
    } else if (platformId === "youtube") {
      const vid = u.searchParams.get("v") || (path.split("/").filter(Boolean).pop() || "");
      info.title = "YouTube";
      info.meta = vid ? "ID: " + vid : "";
      info.id = vid;
    } else if (platformId === "instagram") {
      const seg = path.split("/").filter(Boolean);
      const kinds = ["p", "reel", "reels", "tv"];
      let ki = -1;
      for (let k = 0; k < seg.length; k++) {
        if (kinds.includes(seg[k] ?? "")) {
          ki = k;
          break;
        }
      }
      if (ki !== -1 && seg[ki + 1]) {
        info.kind = seg[ki] === "reels" ? "reel" : (seg[ki] ?? "p");
        info.code = seg[ki + 1] ?? "";
        info.id = info.code;
        info.title = "Instagram · " + info.kind;
        info.meta = "ID: " + info.code;
        if (ki > 0) info.user = seg[ki - 1] ?? "";
      } else {
        info.title = "Instagram";
      }
    } else if (platformId === "x") {
      const sx = path.split("/").filter(Boolean);
      info.title = sx[0] ? "X · @" + sx[0] : "X";
      info.meta = sx[2] ? "ID: " + sx[2] : "";
      info.id = sx[2] || "";
    } else if (platformId === "pinterest") {
      const sp = path.split("/").filter(Boolean);
      info.title = "Pinterest";
      info.id = sp[1] || "";
      info.meta = info.id ? "ID: " + info.id : "";
    } else if (platformId === "facebook") {
      info.title = "Facebook";
    } else if (platformId === "terabox") {
      info.title = "TeraBox";
      const surl = u.searchParams.get("surl");
      info.meta = surl ? "ID: " + surl : "";
    }
  } catch {
    /* keep defaults */
  }
  if (!info.title) info.title = PLATFORMS.find((p) => p.id === platformId)?.name ?? "";
  return info;
}

/* ------------------------------------------------------------------ */
/* Fetch helpers (server-side: no CORS, no proxies needed)             */
/* ------------------------------------------------------------------ */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function fetchWithTimeout(url: string, ms: number, init: RequestInit = {}): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, redirect: "follow" });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, ms: number): Promise<unknown> {
  const r = await fetchWithTimeout(url, ms, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!r.ok) throw new Error("http " + r.status);
  return r.json();
}

async function fetchJsonPost(url: string, body: unknown, ms: number): Promise<unknown> {
  const r = await fetchWithTimeout(url, ms, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error("http " + r.status);
  return r.json();
}

async function fetchText(url: string, ms: number): Promise<string> {
  const r = await fetchWithTimeout(url, ms, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error("http " + r.status);
  return r.text();
}

/* ------------------------------------------------------------------ */
/* Media shape shared by every resolver                                */
/* ------------------------------------------------------------------ */

interface Media {
  title: string;
  author: string;
  cover: string;
  videoHd: string;
  videoNowm: string;
  videoWm: string;
  music: string;
  images: string[];
  directFile: boolean;
}

function emptyMedia(): Media {
  return { title: "", author: "", cover: "", videoHd: "", videoNowm: "", videoWm: "", music: "", images: [], directFile: false };
}

function hasFile(m: Media | null): boolean {
  return !!m && (!!m.videoHd || !!m.videoNowm || !!m.music || m.images.length > 0);
}

/* ------------------------------------------------------------------ */
/* Resolvers                                                           */
/* ------------------------------------------------------------------ */

async function resolveTikTok(url: string): Promise<Media> {
  const j = (await fetchJson("https://www.tikwm.com/api/?url=" + encodeURIComponent(url) + "&hd=1", 15000)) as {
    code?: number;
    data?: {
      title?: string;
      author?: { nickname?: string };
      cover?: string;
      hdplay?: string;
      play?: string;
      wmplay?: string;
      music?: string;
      images?: string[];
    };
  };
  if (!j || j.code !== 0 || !j.data) throw new Error("tikwm: no data");
  const d = j.data;
  return {
    title: d.title || "",
    author: d.author?.nickname ? "@" + d.author.nickname.replace(/^@/, "") : "",
    cover: d.cover || "",
    videoHd: d.hdplay || d.play || "",
    videoNowm: d.play || "",
    videoWm: d.wmplay || "",
    music: d.music || "",
    images: Array.isArray(d.images) ? d.images : [],
    directFile: false,
  };
}

async function resolveOEmbed(url: string): Promise<{ title: string; author: string; cover: string }> {
  // TikTok and YouTube have first-party oEmbed endpoints; noembed covers
  // several other providers. Instagram/Facebook have none (verified).
  const endpoints = [
    "https://www.tiktok.com/oembed?url=" + encodeURIComponent(url),
    "https://www.youtube.com/oembed?url=" + encodeURIComponent(url) + "&format=json",
    "https://noembed.com/embed?url=" + encodeURIComponent(url),
  ];
  for (const ep of endpoints) {
    try {
      const j = (await fetchJson(ep, 9000)) as {
        error?: string;
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      if (j && !j.error && (j.title || j.thumbnail_url)) {
        return { title: j.title || "", author: j.author_name || "", cover: j.thumbnail_url || "" };
      }
    } catch {
      /* try next endpoint */
    }
  }
  throw new Error("oembed: no provider");
}

/* Cobalt (open-source downloader engine) community instances — a POST
   returns a direct file URL for the post. Tried first for Instagram
   because a live instance resolves Reels that embed mirrors can't. */
const COBALT_INSTANCES = [
  "https://cobalt-api.kwiatekmiki.com/",
  "https://api.cobalt.blackcat.sweeux.org/",
  "https://cobalt-api.ayo.icu/",
];

async function resolveViaCobalt(url: string): Promise<Media | null> {
  for (const instance of COBALT_INSTANCES) {
    try {
      const j = (await fetchJsonPost(instance, { url, videoQuality: "max", downloadMode: "auto" }, 15000)) as {
        status?: string;
        url?: string;
        filename?: string;
        audio?: string;
        picker?: { type?: string; url?: string }[];
      };
      if (!j) continue;
      if ((j.status === "tunnel" || j.status === "redirect") && j.url) {
        const m = emptyMedia();
        m.title = j.filename || "";
        m.videoHd = j.url;
        m.videoNowm = j.url;
        m.directFile = true;
        return m;
      }
      if (j.status === "picker" && Array.isArray(j.picker) && j.picker.length) {
        const vids = j.picker.filter((p) => p && p.type === "video" && p.url);
        const photos = j.picker.filter((p) => p && p.type === "photo" && p.url);
        const first = vids[0] || photos[0];
        if (!first) continue;
        const m = emptyMedia();
        m.cover = photos[0]?.url || "";
        m.videoHd = vids[0]?.url || "";
        m.videoNowm = vids[0]?.url || "";
        m.music = j.audio || "";
        m.images = photos.map((p) => p.url || "").filter(Boolean);
        m.directFile = true;
        return m;
      }
    } catch {
      /* instance down — try the next one */
    }
  }
  return null;
}

/* VKrDownloader public API — returns ready download links per quality. */
async function resolveViaVkr(url: string): Promise<Media | null> {
  try {
    const j = (await fetchJson("https://vkrdownloader.xyz/server/src.php?q=" + encodeURIComponent(url), 18000)) as {
      data?: {
        title?: string;
        thumbnail?: string;
        downloads?: { url?: string; format_id?: string; quality?: string; ext?: string; type?: string }[];
      };
    };
    const list = Array.isArray(j?.data?.downloads) ? j.data.downloads : [];
    let best: { url?: string } | null = null;
    let bestQ = -1;
    for (const d of list) {
      if (!d || !d.url) continue;
      const q = parseInt(String(d.format_id || d.quality || "0"), 10) || 0;
      if (/mp4|video/i.test(String(d.ext || d.type || "mp4")) && q >= bestQ) {
        best = d;
        bestQ = q;
      }
    }
    if (!best?.url) return null;
    const m = emptyMedia();
    m.title = j?.data?.title || "";
    m.cover = j?.data?.thumbnail || "";
    m.videoHd = best.url;
    m.videoNowm = best.url;
    m.directFile = true;
    return m;
  } catch {
    return null;
  }
}

/* --- HTML media extraction (og tags / embedded JSON / raw scan) --- */

function ogFrom(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<meta[^>]+(?:property|name)=["']([^"']+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0];
    const key = m[1] ?? "";
    const cm = tag.match(/content=["']([^"']*)["']/i);
    const val = cm?.[1] ?? "";
    if (key && val && !out[key]) out[key] = val.replace(/&amp;/g, "&");
  }
  return out;
}

function mediaFromOg(og: Record<string, string>): Media | null {
  const video = og["og:video:secure_url"] || og["og:video:url"] || og["og:video"] || og["twitter:player:stream"] || og["twitter:player:stream:url"] || "";
  const image = og["og:image"] || og["twitter:image"] || "";
  if (!video && !image) return null;
  const title = og["og:title"] || og["twitter:title"] || "";
  const desc = og["og:description"] || "";
  let author = "";
  const am = desc.match(/^(.*?)\s+on Instagram:/) || title.match(/^(.*?)\s+on Instagram:/);
  if (am?.[1]) author = "@" + am[1].replace(/^@/, "");
  const media = emptyMedia();
  media.title = desc || title;
  media.author = author;
  media.cover = image;
  media.videoHd = video;
  media.videoNowm = video;
  media.images = !video && image ? [image] : [];
  return media;
}

function grabJsonString(html: string, key: string): string {
  const m = html.match(new RegExp('"' + key + '":"((?:[^"\\\\]|\\\\.)*)"'));
  if (!m?.[1]) return "";
  try {
    return JSON.parse('"' + m[1] + '"') as string;
  } catch {
    return m[1].replace(/\\u0026/g, "&").replace(/\\\//g, "/");
  }
}

function mediaFromEmbedHtml(html: string): Media | null {
  const video = grabJsonString(html, "video_url");
  const image = grabJsonString(html, "display_url");
  if (!video && !image) return null;
  const og = ogFrom(html);
  const media = emptyMedia();
  media.title = grabJsonString(html, "caption") || og["og:title"] || "";
  media.cover = image || og["og:image"] || "";
  media.videoHd = video;
  media.videoNowm = video;
  media.images = !video && image ? [image] : [];
  return media;
}

function mediaFromAnyHtml(html: string): Media | null {
  const m = mediaFromOg(ogFrom(html)) || mediaFromEmbedHtml(html);
  if (m && (m.videoHd || m.images.length)) return m;
  // Last-resort scan: embed mirrors sometimes bury the direct CDN file in
  // inline JSON/scripts instead of og: tags.
  const raw = String(html || "")
    .replace(/\\u0026/gi, "&")
    .replace(/&amp;/g, "&")
    .replace(/\\\//g, "/")
    .replace(/\\u003d/gi, "=");
  const vm = raw.match(/https:\/\/[^"'\\\s<>]+\.mp4(?:\?[^"'\\\s<>]*)?/);
  const im = raw.match(/https:\/\/[^"'\\\s<>]*(?:scontent|fbcdn)[^"'\\\s<>]+\.(?:jpg|jpeg|webp)(?:\?[^"'\\\s<>]*)?/i);
  if (vm?.[0] || im?.[0]) {
    const og = ogFrom(html);
    const media = emptyMedia();
    media.title = (m && m.title) || og["og:title"] || og["og:description"] || "";
    media.author = (m && m.author) || "";
    media.cover = (m && m.cover) || im?.[0] || og["og:image"] || "";
    media.videoHd = vm?.[0] || "";
    media.videoNowm = vm?.[0] || "";
    media.images = !vm?.[0] && im?.[0] ? [im[0]] : [];
    return media;
  }
  return m;
}

/* Instagram gets its own chain: Cobalt first, VKr second, then the public
   embed mirrors and Instagram's own embed page, all fetched directly by
   this server (the browser version of this chain needed CORS proxies and
   Instagram blocked it). Returns null when nothing public is fetchable. */
async function resolveInstagram(info: PostInfo): Promise<Media | null> {
  if (!info.code) return null;
  const kind = info.kind || "p";
  const canonical = "https://www.instagram.com/" + kind + "/" + info.code + "/";

  const viaCobalt = await resolveViaCobalt(canonical);
  if (viaCobalt) return viaCobalt;
  const viaVkr = await resolveViaVkr(canonical);
  if (viaVkr) return viaVkr;

  const sources = [
    "https://www.ddinstagram.com/" + kind + "/" + info.code + "/",
    "https://ddinstagram.com/" + kind + "/" + info.code + "/",
    "https://d.ddinstagram.com/" + kind + "/" + info.code + "/",
    "https://g.ddinstagram.com/" + kind + "/" + info.code + "/",
    "https://www.kkinstagram.com/" + kind + "/" + info.code + "/",
    "https://www.vxinstagram.com/" + kind + "/" + info.code + "/",
    "https://www.instagram.com/" + kind + "/" + info.code + "/embed/captioned/",
    "https://www.instagram.com/" + kind + "/" + info.code + "/embed/",
    canonical,
  ];
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    if (!src) continue;
    try {
      const html = await fetchText(src, 10000);
      const m = mediaFromAnyHtml(html);
      if (!m) continue;
      // For a video post the cover alone is not enough — keep looking if
      // this source only gave us a thumbnail.
      if (!m.videoHd && !m.images.length && i < sources.length - 1) continue;
      return m;
    } catch {
      /* try next source */
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

const mediaSchema = z.object({
  title: z.string(),
  author: z.string(),
  cover: z.string(),
  videoHd: z.string(),
  videoNowm: z.string(),
  videoWm: z.string(),
  music: z.string(),
  images: z.array(z.string()),
  directFile: z.boolean(),
});

const analyzeResponse = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
  platformId: z.string(),
  platformName: z.string(),
  sourceUrl: z.string(),
  info: z.object({
    title: z.string(),
    meta: z.string(),
    id: z.string(),
    user: z.string(),
    kind: z.string(),
    code: z.string(),
  }),
  media: mediaSchema.nullable(),
  resolvedBy: z.string(),
});

type AnalyzeResult = z.infer<typeof analyzeResponse>;

function analyzeError(error: string): AnalyzeResult {
  return {
    ok: false,
    error,
    platformId: "",
    platformName: "",
    sourceUrl: "",
    info: { title: "", meta: "", id: "", user: "", kind: "", code: "" },
    media: null,
    resolvedBy: "",
  };
}

type Lang = "id" | "en";

const MSG = {
  badUrl: {
    id: "Link tidak valid. Tempel link lengkap yang diawali https://",
    en: "Invalid link. Paste the full link starting with https://",
  },
  unknownPlatform: {
    id: "Platform tidak dikenali. SociaLoad mendukung TikTok, Instagram, YouTube, Facebook, Pinterest, X, dan TeraBox.",
    en: "Unknown platform. SociaLoad supports TikTok, Instagram, YouTube, Facebook, Pinterest, X, and TeraBox.",
  },
  igNoCode: {
    id: "Link Instagram ini tidak memuat kode postingan. Salin link dari tombol Bagikan pada postingan/Reels (instagram.com/reel/… atau /p/…), bukan link profil.",
    en: "This Instagram link has no post code. Copy the link from the Share button on the post/Reel (instagram.com/reel/… or /p/…), not a profile link.",
  },
  badFileUrl: { id: "URL file tidak valid.", en: "Invalid file URL." },
  fetchFail: {
    id: "Server tidak bisa mengambil file dari sumbernya. Coba analisis ulang link-nya.",
    en: "The server could not fetch the file from its source. Try analyzing the link again.",
  },
  tooBig: {
    id: "File terlalu besar untuk diunduh lewat web (maks 300 MB).",
    en: "The file is too large to download through the web (max 300 MB).",
  },
  notMedia: {
    id: "Sumber mengembalikan halaman web, bukan file media. Coba analisis ulang link-nya.",
    en: "The source returned a web page, not a media file. Try analyzing the link again.",
  },
  emptyFile: { id: "File yang diterima kosong.", en: "The received file was empty." },
  saveFail: { id: "Gagal menyimpan riwayat unduhan.", en: "Failed to save the download history." },
} as const;

export const Actions = {
  analyzeLink: defineAction({
    description:
      "Resolves a public social-media post URL (TikTok, Instagram, YouTube, Facebook, Pinterest, X, TeraBox) on the server and returns its title, author, cover, and direct media file URLs for preview and download.",
    request: z.object({
      url: z.string().trim().min(1).max(2048),
      lang: z.enum(["id", "en"]).default("id"),
    }),
    response: analyzeResponse,
    async handler(_ctx, args): Promise<AnalyzeResult> {
      const lang: Lang = args.lang;
      let u: URL;
      try {
        u = new URL(args.url);
        if (!/^https?:$/.test(u.protocol)) throw new Error("proto");
      } catch {
        return analyzeError(MSG.badUrl[lang]);
      }
      const platform = detectPlatform(u.hostname);
      if (!platform) {
        return analyzeError(MSG.unknownPlatform[lang]);
      }
      const info = parseInfo(platform.id, u);
      if (platform.id === "instagram" && !info.code) {
        return analyzeError(MSG.igNoCode[lang]);
      }

      let media: Media | null = null;
      let resolvedBy = "";
      try {
        if (platform.id === "tiktok") {
          try {
            media = await resolveTikTok(u.href);
            resolvedBy = "tikwm";
          } catch {
            media = await resolveViaCobalt(u.href);
            if (media) resolvedBy = "cobalt";
          }
          if (!media || !media.title || !media.cover) {
            const meta = await resolveOEmbed(u.href).catch(() => null);
            if (meta) {
              if (!media) {
                media = emptyMedia();
                resolvedBy = "oembed";
              }
              media.title = media.title || meta.title;
              media.author = media.author || meta.author;
              media.cover = media.cover || meta.cover;
            }
          }
        } else if (platform.id === "instagram") {
          media = await resolveInstagram(info);
          if (media) resolvedBy = media.directFile ? "cobalt/vkr" : "embed";
        } else {
          media = await resolveViaCobalt(u.href);
          if (media) resolvedBy = "cobalt";
          if (!media) {
            media = await resolveViaVkr(u.href);
            if (media) resolvedBy = "vkr";
          }
          const meta = await resolveOEmbed(u.href).catch(() => null);
          if (meta) {
            if (!media) {
              media = emptyMedia();
              resolvedBy = "oembed";
            }
            media.title = media.title || meta.title;
            media.author = media.author || meta.author;
            media.cover = media.cover || meta.cover;
          }
        }
      } catch {
        media = null;
      }

      return {
        ok: true,
        error: null,
        platformId: platform.id,
        platformName: platform.name,
        sourceUrl: u.href,
        info,
        media,
        resolvedBy,
      };
    },
  }),

  fetchFile: {
    async handler(_ctx: any, args: any) {
      const lang: Lang = args.lang || "id";
      let target: URL;
      try {
        target = new URL(args.mediaUrl);
        if (!/^https?:$/.test(target.protocol)) throw new Error("proto");
      } catch { throw new Error(MSG.badFileUrl[lang]); }
      const res = await fetchWithTimeout(target.href, 120000, { headers: { "User-Agent": UA, Accept: "*/*" } }).catch(() => null);
      if (!res || !res.ok) throw new Error(MSG.fetchFail[lang]);
      const contentType = (res.headers.get("content-type") || "").split(";")[0]?.trim().toLowerCase() ?? "";
      const MAX = 300 * 1024 * 1024;
      const declared = parseInt(res.headers.get("content-length") || "0", 10) || 0;
      if (declared > MAX) throw new Error(MSG.tooBig[lang]);
      if (contentType.startsWith("text/") || contentType === "application/json" || contentType === "application/xhtml+xml") throw new Error(MSG.notMedia[lang]);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error(MSG.emptyFile[lang]);
      if (buf.length > MAX) throw new Error(MSG.tooBig[lang]);
      const headTxt = buf.slice(0, 200).toString("utf8").trimStart().toLowerCase();
      if (headTxt.startsWith("<!doctype") || headTxt.startsWith("<html")) throw new Error(MSG.notMedia[lang]);
      const safeName = sanitizeFilename(args.filename, args.format);
      const id = ++fileSeq;
      const storedType = contentType || defaultTypeFor(args.format);
      files.set(id, { buf, filename: safeName, contentType: storedType, platform: args.platform, sourceUrl: args.sourceUrl, title: args.title || "", author: args.author || "", format: args.format, quality: args.quality || "", createdAt: new Date().toISOString() });
      return { id, downloadUrl: "/file/" + id, filename: safeName, sizeBytes: buf.length, contentType: storedType };
    },
  },
  listDownloads: {
    async handler(_ctx: any, args: any) {
      const limit = Math.min(args?.limit || 30, 100);
      const downloads = [...files.entries()].reverse().slice(0, limit).map(([id, f]: any) => ({
        id, platform: f.platform, sourceUrl: f.sourceUrl, title: f.title, author: f.author,
        format: f.format, quality: f.quality, filename: f.filename, sizeBytes: f.buf.length,
        contentType: f.contentType, downloadUrl: "/file/" + id, createdAt: f.createdAt,
      }));
      return { downloads };
    },
  },
  deleteDownload: {
    async handler(_ctx: any, args: any) { files.delete(args.id); return { ok: true }; },
  },
};

function defaultTypeFor(format: string): string {
  return format === "mp3" ? "audio/mpeg" : format === "photo" ? "image/jpeg" : "video/mp4";
}
function sanitizeFilename(name: string, format: string): string {
  let out = String(name || "").replace(/[\\/:*?"<>|]/g, "-").replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (!out) out = "sociaload-media";
  if (out.length > 140) out = out.slice(0, 140).trim();
  const want = format === "mp3" ? ".mp3" : format === "photo" ? ".jpg" : ".mp4";
  if (!/\.(mp4|mp3|jpg|jpeg|png|webp)$/i.test(out)) out += want;
  return out;
}

/* ---------------- HTTP server (plain Node, no dependencies) ---------------- */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const files = new Map<number, any>();
let fileSeq = 0;
const root = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };

const server = createServer(async (req: any, res: any) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "POST" && url.pathname === "/actions") {
      let body = "";
      for await (const chunk of req) { body += chunk; if (body.length > 1e6) throw new Error("too large"); }
      const { action, args } = JSON.parse(body || "{}");
      const fn = (Actions as any)[action];
      if (!fn) { res.writeHead(404, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: "unknown action" })); }
      try {
        const data = await fn.handler({}, args || {});
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ data }));
      } catch (e: any) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: String(e?.message || e) }));
      }
    }
    const fm = url.pathname.match(/^\/file\/(\d+)$/);
    if (req.method === "GET" && fm) {
      const f = files.get(parseInt(fm[1], 10));
      if (!f) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "content-type": f.contentType, "content-length": f.buf.length, "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(f.filename) });
      return res.end(f.buf);
    }
    let p = url.pathname === "/" ? "/index.html" : url.pathname;
    const filePath = join(root, normalize(p).replace(/^(\.\.\/)+/, ""));
    const data = await readFile(filePath).catch(() => null);
    if (!data) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[extname(filePath)] || "application/octet-stream" });
    return res.end(data);
  } catch (e: any) {
    res.writeHead(500, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: String(e?.message || e) }));
  }
});
const port = parseInt(process.env.PORT || "3000", 10);
server.listen(port, () => console.log("SociaLoad server listening on " + port));
