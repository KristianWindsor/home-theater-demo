# media/

Put your files here (this folder is mounted into the container at `/media`):

```
media/
  demos/    your own surround test clips (video), or surround music demos (audio)
  movies/   standalone movie scenes, one video per scene. Subfolders are fine
  music/    any common audio format; one folder per album works nicely. A video with the same
            name as a song is its music video (scripts/fetch_music_video.py makes both from YouTube)
  trailers/ Dolby / DTS / THX trailers (video), one folder per brand: trailers/Dolby/Spheres.mp4.
            A .jpg with the same name is its poster. Older SD ones go in a Classics folder inside
            their brand's (trailers/Dolby/Classics/Canyon.mp4), shown with "Classics (SD)" ticked
  sounds/   optional speaker clicks in place of the synthesized ones: one per speaker (FL.flac, FC.flac,
            SR.flac, LFE.flac...) or mains.flac for any without its own. Any level; the app sets it
  formats/  optional channel-ID clips for Settings > Format test (file names in
            public/js/screens/formattest.js)
```

List each scene file under `movies` in `config/catalog.json` with its source film title in `film`.
Only those files appear in Movie Scenes. For clips with TrueHD or DTS audio, run
`scripts/prepare_media.py` on the exported scene before adding it. See [Scenes](../README.md#scenes).

No media yet? `python3 scripts/make_test_media.py media` generates original test files.
