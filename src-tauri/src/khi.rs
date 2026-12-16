//! Turns KHInsider HTML into plain data for the UI.

use std::collections::HashSet;
use std::sync::OnceLock;

use regex::Regex;
use scraper::{ElementRef, Html, Selector};
use serde::Serialize;
use serde_json::{Map, Value};

use crate::fetch::BASE;

fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).unwrap())
}
fn sel(s: &str) -> Selector {
    Selector::parse(s).unwrap()
}

fn album_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^/game-soundtracks/album/[^/]+$")
}
fn type_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i)^(Soundtracks?|Gamerips?|Arrangements?|Remix(es)?|Singles?|Compilations?|Inspired By)$")
}

/// Text content with runs of whitespace collapsed.
fn text(el: ElementRef) -> String {
    el.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}
fn base() -> url::Url {
    url::Url::parse(BASE).unwrap()
}
pub fn path_of(href: &str) -> Option<String> {
    base().join(href).ok().map(|u| u.path().to_string())
}
fn abs(src: &str) -> String {
    if src.is_empty() {
        return String::new();
    }
    base().join(src).map(|u| u.to_string()).unwrap_or_default()
}
/// Album list thumbnails are tiny; the /thumbs/ variant is the same image at a usable size.
fn big_thumb(src: String) -> String {
    src.replace("/thumbs_small/", "/thumbs/")
}
fn has_class(el: &ElementRef, tag: &str, class: &str) -> bool {
    el.value().name() == tag && el.value().classes().any(|c| c == class)
}
fn inside(el: &ElementRef, tag: &str, class: &str) -> bool {
    el.ancestors().filter_map(ElementRef::wrap).any(|a| has_class(&a, tag, class))
}
fn page_content(doc: &Html) -> ElementRef<'_> {
    doc.select(&sel("#pageContent")).next().or_else(|| doc.select(&sel("body")).next()).unwrap_or_else(|| doc.root_element())
}

#[derive(Serialize, Clone)]
pub struct AlbumRow {
    pub path: String,
    pub title: String,
    pub thumb: String,
    pub year: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub platforms: String,
}

fn parse_album_rows(root: ElementRef) -> Vec<AlbumRow> {
    let (tr_s, a_s, icons_s, large_s, plat_s, img_s) = (
        sel("tr"),
        sel("a[href]"),
        sel(".material-icons"),
        sel("td.albumIconLarge"),
        sel("a[href*='/game-soundtracks/']:not([href*='/album/'])"),
        sel("td.albumIcon img"),
    );
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for tr in root.select(&tr_s) {
        if tr.select(&large_s).next().is_some() {
            continue; // "Top 12" tiles, handled by parse_large_tiles
        }
        // The icon cell can hold a placeholder icon whose text ("audiotrack") isn't the title.
        let title_a = tr.select(&a_s).find(|a| {
            let p = path_of(a.value().attr("href").unwrap_or(""));
            p.as_deref().map(|p| album_re().is_match(p)).unwrap_or(false)
                && !inside(a, "td", "albumIcon")
                && a.select(&icons_s).next().is_none()
                && !text(*a).is_empty()
        });
        let Some(title_a) = title_a else { continue };
        let path = path_of(title_a.value().attr("href").unwrap_or("")).unwrap_or_default();
        if !seen.insert(path.clone()) {
            continue;
        }
        let (mut year, mut kind, mut platforms) = (String::new(), String::new(), String::new());
        for td in tr.children().filter_map(ElementRef::wrap) {
            let t = text(td);
            if t.len() == 4 && t.chars().all(|c| c.is_ascii_digit()) {
                year = t;
            } else if type_re().is_match(&t) {
                kind = t;
            } else if td.select(&plat_s).next().is_some() {
                platforms = t;
            }
        }
        let img = tr.select(&img_s).next().and_then(|i| i.value().attr("src")).unwrap_or("");
        out.push(AlbumRow { path, title: text(title_a), thumb: big_thumb(abs(img)), year, kind, platforms });
    }
    out
}

fn parse_large_tiles(root: ElementRef) -> Vec<AlbumRow> {
    let (p_s, img_s) = (sel("p"), sel("img"));
    root.select(&sel("td.albumIconLarge a[href]"))
        .filter_map(|a| {
            let path = path_of(a.value().attr("href")?)?;
            if !album_re().is_match(&path) {
                return None;
            }
            let title = a.select(&p_s).next().map(text).filter(|t| !t.is_empty()).unwrap_or_else(|| text(a));
            let thumb = abs(a.select(&img_s).next().and_then(|i| i.value().attr("src")).unwrap_or(""));
            Some(AlbumRow { path, title, thumb, year: String::new(), kind: String::new(), platforms: String::new() })
        })
        .collect()
}

fn parse_pagination(root: ElementRef) -> (u32, u32) {
    static R: OnceLock<Regex> = OnceLock::new();
    let t = root.select(&sel(".pagination .counter")).next().map(text).unwrap_or_default();
    match re(&R, r"(?i)Page (\d+) of (\d+)").captures(&t) {
        Some(c) => (c[1].parse().unwrap_or(1), c[2].parse().unwrap_or(1)),
        None => (1, 1),
    }
}

#[derive(Serialize)]
pub struct Section {
    pub title: String,
    pub albums: Vec<AlbumRow>,
}
#[derive(Serialize)]
pub struct Series {
    pub name: String,
    pub path: String,
}
#[derive(Serialize)]
pub struct Home {
    pub sections: Vec<Section>,
    pub series: Vec<Series>,
    pub stats: Vec<String>,
}

pub fn parse_home(html: &str) -> Home {
    let doc = Html::parse_document(html);
    let pc = page_content(&doc);
    let table_s = sel("table");
    let mut sections = Vec::new();
    for h in pc.select(&sel("h3.latestSoundtrackHeading")) {
        let block = h
            .next_siblings()
            .filter_map(ElementRef::wrap)
            .take_while(|e| e.value().name() != "h3")
            .find(|e| e.value().name() == "table" || e.select(&table_s).next().is_some());
        if let Some(block) = block {
            let albums = parse_album_rows(block);
            if !albums.is_empty() {
                sections.push(Section { title: text(h), albums });
            }
        }
    }
    let series = pc
        .select(&sel("#homepagePopularSeries a[href]"))
        .filter_map(|a| Some(Series { name: text(a), path: path_of(a.value().attr("href")?)? }))
        .collect();
    let stats = pc.select(&sel("#homepageText b")).take(3).map(text).collect();
    Home { sections, series, stats }
}

#[derive(Serialize)]
pub struct List {
    pub title: String,
    pub featured: Vec<AlbumRow>,
    pub albums: Vec<AlbumRow>,
    pub count: String,
    pub page: u32,
    pub pages: u32,
}

pub fn parse_list(html: &str) -> List {
    static FOUND: OnceLock<Regex> = OnceLock::new();
    static TOP: OnceLock<Regex> = OnceLock::new();
    let doc = Html::parse_document(html);
    let pc = page_content(&doc);
    let featured = parse_large_tiles(pc);
    let albums = parse_album_rows(pc);
    let count = re(&FOUND, r"(?i)Found ([\d,]+) matching albums?").captures(&text(pc)).map(|c| c[1].to_string()).unwrap_or_default();
    let headings: Vec<String> = pc.select(&sel("h2")).map(text).filter(|t| !t.is_empty()).collect();
    let top = re(&TOP, r"(?i)^Top \d+");
    let title = headings.iter().find(|h| !top.is_match(h)).or(headings.first()).cloned().unwrap_or_default();
    let (page, pages) = parse_pagination(pc);
    List { title, featured, albums, count, page, pages }
}

#[derive(Serialize, Clone)]
pub struct Image {
    pub full: String,
    pub thumb: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub song_path: String,
    pub name: String,
    pub duration: String,
    pub dur_sec: u32,
    pub cd: String,
    pub num: String,
    pub sizes: Map<String, Value>,
    pub album_path: String,
    pub album_title: String,
    pub cover: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Album {
    pub path: String,
    pub title: String,
    pub meta: Map<String, Value>,
    pub images: Vec<Image>,
    pub cover: String,
    pub formats: Vec<String>,
    pub tracks: Vec<Track>,
    pub total_time: String,
    pub total_sizes: Map<String, Value>,
    pub multi_disc: bool,
}

fn duration_to_sec(d: &str) -> u32 {
    let parts: Vec<Option<u32>> = d.split(':').map(|p| p.trim().parse().ok()).collect();
    if d.trim().is_empty() || parts.iter().any(|p| p.is_none()) {
        return 0;
    }
    parts.into_iter().flatten().fold(0, |acc, n| acc * 60 + n)
}

pub fn parse_album(html: &str, path: &str) -> Album {
    static META: OnceLock<Regex> = OnceLock::new();
    static BR: OnceLock<Regex> = OnceLock::new();
    static CHANGE: OnceLock<Regex> = OnceLock::new();
    static FMT: OnceLock<Regex> = OnceLock::new();
    static NUM: OnceLock<Regex> = OnceLock::new();
    let doc = Html::parse_document(html);
    let pc = page_content(&doc);
    let title = pc.select(&sel("h2")).next().map(text).unwrap_or_default();

    // Metadata paragraph: "Key: value" lines separated by <br>.
    let mut meta = Map::new();
    let meta_re = re(&META, r"(?i)Number of Files|Total Filesize|Date Added");
    if let Some(p) = pc.select(&sel("p")).find(|p| meta_re.is_match(&p.text().collect::<String>())) {
        let inner = p.inner_html();
        for chunk in re(&BR, r"(?i)<br\s*/?>").split(&inner) {
            let frag = Html::parse_fragment(chunk);
            let line = text(frag.root_element());
            let line = re(&CHANGE, r"(?i)\s*\|\s*Change Log.*$").replace(&line, "").to_string();
            if let Some(i) = line.find(':') {
                if i > 0 {
                    meta.insert(line[..i].trim().to_string(), Value::String(line[i + 1..].trim().to_string()));
                }
            }
        }
    }

    let img_s = sel("img");
    let images: Vec<Image> = pc
        .select(&sel(".albumImage a[href]"))
        .map(|a| Image {
            full: abs(a.value().attr("href").unwrap_or("")),
            thumb: abs(a.select(&img_s).next().and_then(|i| i.value().attr("src")).unwrap_or("")),
        })
        .collect();
    let cover = images.first().map(|i| i.thumb.clone()).unwrap_or_default();

    let table = pc.select(&sel("#songlist")).next();
    let headers: Vec<String> = table.map(|t| t.select(&sel("#songlist_header th")).map(text).collect()).unwrap_or_default();
    let has_cd = headers.iter().any(|h| h == "CD");
    let name_idx = headers.iter().position(|h| h.to_lowercase().contains("song name"));
    let fmt_re = re(&FMT, r"^[A-Z0-9]{2,5}$");
    let formats: Vec<String> = headers
        .iter()
        .skip(name_idx.map(|i| i + 1).unwrap_or(0))
        .filter(|h| fmt_re.is_match(h) && h.as_str() != "CD")
        .cloned()
        .collect();

    let num_re = re(&NUM, r"^\d+\.?$");
    let (tr_s, click_s, a_s, play_s) = (sel("tr"), sel("td.clickable-row"), sel("a[href]"), sel(".playTrack"));
    let mut tracks: Vec<Track> = Vec::new();
    if let Some(table) = table {
        for tr in table.select(&tr_s) {
            let id = tr.value().id().unwrap_or("");
            if id == "songlist_header" || id == "songlist_footer" {
                continue;
            }
            let clickable: Vec<ElementRef> = tr.select(&click_s).collect();
            let Some(first) = clickable.first() else { continue };
            let Some(a) = first.select(&a_s).next() else { continue };
            let href = a.value().attr("href").unwrap_or("").to_string();
            let tds: Vec<ElementRef> = tr.children().filter_map(ElementRef::wrap).collect();
            let first_idx = tds.iter().position(|td| td.id() == first.id()).unwrap_or(0);
            let pre: Vec<ElementRef> = tds[..first_idx].iter().filter(|td| td.select(&play_s).next().is_none()).copied().collect();
            let has_duration = clickable.len() >= formats.len() + 2;
            let duration = if has_duration { text(clickable[1]) } else { String::new() };
            let size_cells = &clickable[if has_duration { 2 } else { 1 }.min(clickable.len())..];
            let mut sizes = Map::new();
            for (i, f) in formats.iter().enumerate() {
                if let Some(c) = size_cells.get(i) {
                    let s = text(*c);
                    if !s.is_empty() {
                        sizes.insert(f.clone(), Value::String(s));
                    }
                }
            }
            let num = pre.iter().filter(|td| num_re.is_match(&text(**td))).last().map(|td| text(*td).replace('.', ""));
            tracks.push(Track {
                id: path_of(&href).unwrap_or_default(),
                song_path: href,
                name: text(a),
                dur_sec: duration_to_sec(&duration),
                duration,
                cd: if has_cd { pre.first().map(|td| text(*td)).unwrap_or_default() } else { String::new() },
                num: num.unwrap_or_else(|| (tracks.len() + 1).to_string()),
                sizes,
                album_path: path.to_string(),
                album_title: title.clone(),
                cover: cover.clone(),
            });
        }
    }

    let totals: Vec<String> = table
        .and_then(|t| t.select(&sel("#songlist_footer")).next())
        .map(|f| f.select(&sel("th")).map(text).filter(|t| !t.is_empty() && t != "Total:").collect())
        .unwrap_or_default();
    let mut total_sizes = Map::new();
    for (i, f) in formats.iter().enumerate() {
        total_sizes.insert(f.clone(), Value::String(totals.get(i + 1).cloned().unwrap_or_default()));
    }
    let discs: HashSet<&str> = tracks.iter().map(|t| t.cd.as_str()).filter(|c| !c.is_empty()).collect();
    let multi_disc = discs.len() > 1;

    Album {
        path: path.to_string(),
        title,
        meta,
        images,
        cover,
        formats,
        tracks,
        total_time: totals.first().cloned().unwrap_or_default(),
        total_sizes,
        multi_disc,
    }
}

#[derive(Serialize, Clone)]
pub struct Link {
    pub format: String,
    pub url: String,
    pub size: String,
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#039;", "'")
}

/// A song page lists one direct CDN link per available format (MP3, FLAC, OGG, M4A...).
pub fn parse_song_links(html: &str) -> Vec<Link> {
    static LINK: OnceLock<Regex> = OnceLock::new();
    static AUDIO: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    // <a href=URL><span class="songDownloadLink"> … download as … FLAC</span></a> (33.98 MB)
    // The wording inside the link changes now and then, so the format is the link text's last word.
    let link_re = re(&LINK, r#"(?is)<a\s+href="([^"]+)"[^>]*>\s*<span class="songDownloadLink">(.*?)</a>\s*(?:\(([^)]+)\))?"#);
    let tag = re(&TAG, r"(?s)<[^>]*>");
    let mut links: Vec<Link> = link_re
        .captures_iter(html)
        .filter_map(|c| {
            let text = tag.replace_all(&c[2], " ");
            let format = text.split_whitespace().last()?.to_uppercase();
            if !format.chars().all(|ch| ch.is_ascii_alphanumeric()) || format.len() > 6 {
                return None;
            }
            Some(Link { format, url: decode_entities(&c[1]), size: c.get(3).map(|m| m.as_str().trim().to_string()).unwrap_or_default() })
        })
        .collect();
    if links.is_empty() {
        if let Some(c) = re(&AUDIO, r#"(?i)<audio[^>]+src="([^"]+)""#).captures(html) {
            let url = decode_entities(&c[1]);
            let ext = url.rsplit('.').next().unwrap_or("mp3").to_uppercase();
            links.push(Link { format: ext, url, size: String::new() });
        }
    }
    links
}

/// The site serves a random album at /random-album itself; recover its real path from its links.
pub fn random_album_path(final_url: &str, html: &str) -> Option<String> {
    static LINK: OnceLock<Regex> = OnceLock::new();
    if let Ok(u) = url::Url::parse(final_url) {
        if album_re().is_match(u.path()) {
            return Some(u.path().to_string());
        }
    }
    re(&LINK, r#"(?i)href="(/game-soundtracks/album/[^/"]+)/(?:change_log|[^"]+\.(?:mp3|flac|ogg|m4a))""#)
        .captures(html)
        .map(|c| c[1].to_string())
}
