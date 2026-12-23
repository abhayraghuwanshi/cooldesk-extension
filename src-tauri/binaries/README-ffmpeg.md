# ffmpeg in CoolDesk

CoolDesk includes `ffmpeg` 9.0.1 (https://ffmpeg.org), licensed under the
GNU Lesser General Public License v2.1 or later, and dav1d 1.5.4
(https://code.videolan.org/videolan/dav1d), BSD 2-clause, linked into it.
It is used only to convert videos the system can't play for CoolDesk's viewer.
Their licences are in COPYING.LGPLv2.1 and COPYING.dav1d next to this file.

Built by `scripts/build-ffmpeg.sh` from the unmodified release sources:

- https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz
- https://downloads.videolan.org/pub/videolan/dav1d/1.5.4/dav1d-1.5.4.tar.xz

ffmpeg configure flags:

```
--prefix=<build>/prefix --cc=clang --extra-cflags=-mmacosx-version-min=11.0 -I<build>/prefix/include --extra-ldflags=-mmacosx-version-min=11.0 -L<build>/prefix/lib --pkg-config-flags=--static --disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug --disable-ffplay --disable-ffprobe --disable-avdevice --enable-static --disable-shared --enable-videotoolbox --enable-zlib --enable-libdav1d --enable-protocol=file,pipe --enable-demuxer=mov,matroska,avi,asf,flv,mpegts,mpegps,mpegvideo,ogg,dv --enable-decoder=libdav1d,h264,hevc,vp8,vp9,mpeg1video,mpeg2video,mpeg4,h263,msmpeg4v1,msmpeg4v2,msmpeg4v3,wmv1,wmv2,wmv3,vc1,theora,prores,mjpeg,dvvideo,flv,vp6,vp6f,vp6a,adpcm_swf,nellymoser,amrnb,amrwb,aac,aac_latm,mp3,mp3float,mp2,mp2float,ac3,eac3,dca,truehd,mlp,opus,vorbis,flac,alac,wmav1,wmav2,wmapro,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_f32le,pcm_u8,pcm_alaw,pcm_mulaw,pcm_bluray,pcm_dvd,adpcm_ima_qt --enable-parser=h264,hevc,av1,vp8,vp9,mpegvideo,mpeg4video,h263,vc1,mjpeg,dvd_nav,aac,aac_latm,ac3,dca,mlp,mpegaudio,opus,vorbis,flac --enable-encoder=h264_videotoolbox,aac,mjpeg --enable-muxer=mp4,image2,null --enable-filter=scale,format,aformat,aresample,null,anull,copy,acopy --enable-bsf=aac_adtstoasc,extract_extradata
```
