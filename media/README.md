# media/

Put your files here (this folder is mounted into the container at `/media`):

```
media/
  demos/    your own surround test clips (video), or surround music demos (audio)
  movies/   films; MKV or MP4. One file per film, sub-folders are fine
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

Blu-ray / UHD rips usually need one pass of `scripts/prepare_media.py` so their audio
plays in a browser (lossless; see the main README).

No media yet? `python3 scripts/make_test_media.py media` generates original test files.
