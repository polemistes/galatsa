# Media files for the tests

Made for the tests with FFmpeg from its own test sources (a test picture and
silence, so that running the tests makes no sound), so they are ours
(GPL-3.0-or-later, as the rest of the tests):

    ffmpeg -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" -f lavfi -t 2 -i "anullsrc=r=48000:cl=mono" -c:v libvpx -b:v 150k -c:a libopus -b:a 24k -shortest clip.webm
    ffmpeg -f lavfi -i "testsrc2=size=320x180:rate=30:duration=2" -f lavfi -t 2 -i "anullsrc=r=48000:cl=mono" -c:v libx264 -pix_fmt yuv420p -profile:v baseline -b:v 120k -c:a aac -b:a 24k -movflags +faststart -shortest clip.mp4
    ffmpeg -f lavfi -t 2 -i "anullsrc=r=48000:cl=mono" -c:a libopus -b:a 24k tone.ogg
    ffmpeg -f lavfi -t 2 -i "anullsrc=r=48000:cl=mono" -c:a libmp3lame -b:a 32k tone.mp3
    ffmpeg -f lavfi -t 1 -i "anullsrc=r=8000:cl=mono" -c:a pcm_u8 tone.wav

- `clip.webm`: VP8 and Opus, which every engine the tests run in plays; 640 by
  360, so that it gets a still picture (a reduced version is made from a long
  side of 384 pixels, as for images).
- `clip.mp4`: H.264 and AAC, which the Chromium of the tests does not play
  (it is built without them), so it shows the message for a format this
  machine cannot play.
- `tone.*`: two seconds (one for WAV) of silence: a sound that plays to its
  end without being heard.
