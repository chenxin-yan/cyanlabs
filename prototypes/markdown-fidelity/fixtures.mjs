// Synthetic Atlas only. This lookup table is not an implementation of ADR-0013.
export const fixtures = {
  'Projects/Field notebook.md': '# Field notebook\n\nWrite **one clear observation**, then connect it to [[Topic#Evidence|the evidence]].\n\n- [ ] Check the claim\n- [x] Keep the original source\n\n> A useful note preserves its reasoning.\n\n![A small local image](pixel.png)\n\n![[Topic#Evidence]]\n\n| Observation | Confidence |\n| --- | --- |\n| Source stays ordinary text | High |\n| Phone input feels right | Try it |\n\n```typescript\nconst saved = acknowledgement.accepted;\n```\n\n[External reading](https://example.org/reading)\n',
  '03 resources/zettel/ideas/Preserve the source.md': '---\ntags: [idea]\naliases: []\nsources: []\ntopics: ["[[Topic]]"]\ncustom: {keep: "exactly", spacing:  true} # unknown, preserved\n---\n\n# Preserve the source\n\nAn *Idea* keeps both its explanation and its authored spelling.  \nThis line follows a hard break.\n\n[[Topic]] and [[Topic#Evidence|supporting evidence]] stay as written.\n',
  'Topic.md': '---\ntags: [topic]\naliases: []\nparents: []\n---\n\n# Topic\n\n## Evidence\n\nA claim is stronger when its source can be inspected.\n\nDo not silently replace the author’s spelling.\n\n## Questions\n\nWhat remains unverified?\n',
  'Mixed newlines.md': '\ufeff# Exact bytes\r\n\r\nEdit THIS word, not the surrounding bytes.  \n\nKeep __bold__ and *italic*.\r\n\tTabbed line\n\n[reference]: ./Topic.md "A title"\r\n',
  'Unsupported.md': '# Source fallback\n\nA normal paragraph remains editable.\n\n$$x^2$$\n\n> [!warning] Obsidian callout\n\n[[Topic#^block-id]]\n\n<!-- Preserve this comment verbatim. -->\n\n[^footnote]: Keep this too.\n',
  'Hostile.md': '# Never execute this\n\n<img src="https://tracker.invalid/pixel" onerror="alert(1)">\n\n<script>window.hostileExecuted = true</script>\n\n![Remote](https://tracker.invalid/image.png)\n\n[Unsafe](javascript:alert(1))\n\n![[evil.svg]]\n',
  'Remote resources.md': '# Safe placeholders\n\n![Blocked image](https://tracker.invalid/pixel)\n\n[Unsafe destination](javascript:alert%281%29)\n\n![[evil.svg]]\n\n![[missing.pdf]]\n',
};
export const references = {
  Topic: { path: 'Topic.md', excerpt: 'Topic\n\nEvidence\nA claim is stronger when its source can be inspected.\nDo not silently replace the author’s spelling.\n\nQuestions\nWhat remains unverified?' },
  'Topic#Evidence': { path: 'Topic.md', excerpt: 'Evidence\n\nA claim is stronger when its source can be inspected.\n\nDo not silently replace the author’s spelling.' },
};
// A fixed PNG fixture, never a URL supplied by note content.
export const raster = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMZkAAAAASUVORK5CYII=';
