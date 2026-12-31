# Bean Gallery release instructions

## Download Uploader version

- For every change to the packaged uploader, increment the integer in `tools/uploader/VERSION` before publishing. Never reuse a published version for a changed ZIP.
- Run `python3 tools/build_uploader.py` with the pinned dependencies in `tools/uploader/requirements.txt`. Commit the updated sources, `public/bean-uploader.zip` and `public/uploader-release.json` together.
- Run `python3 -I tools/test_uploader.py` and `npm run build`. Verify that the ZIP version, release JSON, download guide and Settings → Download Uploader SVG badge all agree.
- The badge shows the latest downloadable version. Keep it driven by the release JSON. Never hardcode the number in the icon. Gallery-only changes leave the uploader version unchanged.

## Theme & icon pack test-before-deploy gate

- For every new or updated occasion icon pack or theme CSS, follow [`THEME-ICON-TEST-AND-DEPLOY.md`](THEME-ICON-TEST-AND-DEPLOY.md) end-to-end before committing or pushing.
- Every automated icon test (all 47 roles, RGBA transparency, GIF checks, `occasions.json`), every unit & CSS regression test (`npm run build && npm test && git diff --check`), and all 6 headless browser visual checks (desktop, mobile, open Settings menu over `#toolbar`, open three-dot `.media-menu` on `.card`, scrolled `#modal` `.modalbar` + `download-uploader.html`, and Work tab `#workPanel` + Occasion Selector) must pass with zero failures before deploy.
