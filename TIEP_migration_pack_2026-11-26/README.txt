TIEP Import Register - migration pack (26 Nov 2026)

This pack holds everything that is NOT the app's database. The database itself
is exported from the app: Settings > General & Documents > "Export all data".
That zip has collections/*.json (every record, every field, as stored),
embedded/, assets/, derived/ and counts.json.

embedded/lbdata.json    logbook history, summary, findings, totals - exact text of the page's lbdata block
embedded/expdata.json   export sales list (164 invoices, 82 SKUs, 14 voids, EXP-1845 merge) - exact text of the expdata block
assets/                 the 4 uploaded PDFs, named <assetId>_<file>; assets.json lists size, sha256 and owning record
                        (sha256 checked against the app's asset store: all 4 identical)
source_files/           the spreadsheets and PDFs the register was built from
Project docs            the three TIEP Cancellation notes stay in the claude.ai Project (claude/tiep-*.md)
CHAT_ONLY_NOTES.md      rules in the page code, decisions, corrections not entered, open questions
