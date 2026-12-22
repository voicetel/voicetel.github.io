"""Validate the generated site before uploading the Pages artifact."""

import json
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "_site"
ORIGIN = json.loads((ROOT / "src/_data/site.json").read_text())["url"]
TODAY = datetime.now(timezone.utc).date()


def check(condition, message):
	if not condition:
		raise ValueError(message)


class Page(HTMLParser):
	def __init__(self, path):
		super().__init__()
		self.canonical = self.modified = self.feed_url = None
		self.entries = {}
		self.entry = self.field = None
		self.feed(path.read_text())
		self.close()

	def handle_starttag(self, tag, attrs):
		a = dict(attrs)
		if tag == "link" and a.get("rel") == "canonical":
			self.canonical = a["href"]
		if tag == "link" and a.get("type") == "application/atom+xml":
			self.feed_url = a["href"]
		if tag == "meta" and a.get("property") == "article:modified_time":
			self.modified = a["content"][:10]
		if tag == "li" and a.get("id", "").startswith("change-"):
			key = a["id"]
			check(key not in self.entries, f"Duplicate HTML entry: {key}")
			self.entry = self.entries[key] = {"title": "", "summary": ""}
		if self.entry is not None:
			if tag == "a":
				self.entry["url"] = ORIGIN + a["href"]
				self.field = "title"
			elif a.get("class") == "changelog-summary":
				self.field = "summary"

	def handle_endtag(self, tag):
		if tag in ("a", "span", "li"):
			self.field = None
		if tag == "li":
			self.entry = None

	def handle_data(self, data):
		if self.field:
			self.entry[self.field] += data


def validate():
	urls = set()
	feed_url = ORIGIN + "/changelog/feed.xml"
	for item in ET.parse(SITE / "sitemap.xml").findall("{*}url"):
		url = item.findtext("{*}loc")
		modified = item.findtext("{*}lastmod")
		check(url.startswith(ORIGIN + "/") and url not in urls, f"Invalid sitemap URL: {url}")
		check(date.fromisoformat(modified) <= TODAY, f"Future modification date: {url}")
		urls.add(url)
		path = SITE / urlsplit(url).path.lstrip("/") / "index.html"
		check(path.is_file(), f"Missing sitemap destination: {url}")
		page = Page(path)
		check(page.canonical == url, f"Canonical URL mismatch: {url}")
		check(page.modified == modified, f"Modification date mismatch: {url}")
		check(page.feed_url == feed_url, f"Atom discovery missing: {url}")
	check(ORIGIN + "/changelog/" in urls, "Changelog missing from sitemap")
	entries = Page(SITE / "changelog/index.html").entries
	feed = ET.parse(SITE / "changelog/feed.xml")
	check(feed.find("{*}link[@rel='self']").get("href") == feed_url, "Incorrect feed URL")
	updated = datetime.fromisoformat(feed.findtext("{*}updated").replace("Z", "+00:00"))
	for item in feed.findall("{*}entry"):
		key = item.findtext("{*}id").removeprefix(ORIGIN + "/changelog/#")
		entry = entries.pop(key, None)
		check(entry is not None, f"Duplicate or unmatched Atom ID: {key}")
		stamp = datetime.fromisoformat(item.findtext("{*}updated").replace("Z", "+00:00"))
		check(stamp <= updated and key.startswith(f"change-{stamp.date()}-"), f"Incorrect Atom date: {key}")
		url = item.find("{*}link").get("href")
		check(url in urls and entry["url"] == url, f"Invalid Atom destination: {key}")
		for field in ("title", "summary"):
			check(entry[field] == item.findtext("{*}" + field), f"Atom {field} mismatch: {key}")
	check(not entries, f"Missing Atom entries: {list(entries)}")
	print(f"Verified {len(urls)} sitemap URLs and {len(feed.findall('{*}entry'))} changelog entries.")


if __name__ == "__main__":
	validate()
