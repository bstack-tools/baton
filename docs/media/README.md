# README images

Baton is named after the relay baton: one agent session hands its notes to the next. So the images show Dash, a relay baton who checks the notes before they are passed on. Bib 404, because he finds what is missing.

`build.py` draws all of them, so change it and not the images:

```sh
pip install playwright pillow
python3 docs/media/build.py
```

It uses your installed Chrome and fetches the fonts from Google Fonts. The four claims in `checked-*` are the ones in the README's terminal example, which is a real run.

`social.png` is the card people see when they share a link to the repo. GitHub does not read it from here: upload it by hand under Settings > General > Social preview.
