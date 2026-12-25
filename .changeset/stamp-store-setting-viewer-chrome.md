---
'@embedpdf/viewer-chrome': minor
---

`plugins.stamp.store: false` keeps the user's stamps and signatures only while the viewer is open: nothing is read from the browser, nothing is written, and no database is created. Use it on a public page or a shared computer. The default, `true`, still keeps them in IndexedDB for the next visit.
