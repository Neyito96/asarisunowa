#!/usr/bin/env bash
# 朝リスの輪 ポッドキャスト仕上げレシピ
# 使い方: ./mix.sh 本編の音声 BGMの音楽 できあがり.mp3
# 必要なもの: ffmpeg と python3（どちらも無料）
#
# やること:
#   1. 声: こもりを取ってはっきりさせ、2段階で大小の差をならし、音圧をそろえる（-16 LUFS）
#   2. BGM: 最初の5秒は普通の音量 → 声の後ろでは小さく、話している間はさらに自動で下げる → 最後はフェードアウト
#   本編は切らない（編集しない方針）
set -euo pipefail

VOICE="$1"; BGM="$2"; OUT="${3:-episode.mp3}"
INTRO=5        # 声が始まるまでのBGMだけの秒数
BED=0.12       # 声の後ろのBGMの大きさ（1=元の大きさ）。さらに話している間は自動で下がる
OUTRO_UP=0.6   # 声が終わったあとBGMを戻す大きさ
FADE=8         # 最後のフェードアウトの秒数
TARGET=-16     # 仕上がりの音圧（LUFS）。-16 はプロのポッドキャストの標準

W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT

# --- 1. 声の下ごしらえ（こもり取り・はっきりさせる・圧縮） ---
EQ="highpass=f=90,equalizer=f=240:width_type=o:width=1.2:g=-5,equalizer=f=450:width_type=o:width=1:g=-1.5,equalizer=f=3500:width_type=o:width=1.4:g=4,highshelf=f=8000:g=3,deesser=i=0.3,acompressor=threshold=-24dB:ratio=2.5:attack=15:release=250:makeup=3,acompressor=threshold=-12dB:ratio=4:attack=3:release=60:makeup=1"
ffmpeg -hide_banner -loglevel error -y -i "$VOICE" -vn -ac 1 -ar 48000 -af "$EQ" "$W/voice_eq.wav"

# 音圧をそろえる（2回測って正確に）
STATS=$(ffmpeg -hide_banner -nostats -i "$W/voice_eq.wav" -af "loudnorm=I=$TARGET:TP=-1.5:LRA=9:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')
get() { echo "$STATS" | python3 -c "import json,sys;print(json.load(sys.stdin)['$1'])"; }
ffmpeg -hide_banner -loglevel error -y -i "$W/voice_eq.wav" -af "loudnorm=I=$TARGET:TP=-1.5:LRA=9:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset):linear=true" -ar 48000 "$W/voice.wav"

VDUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$W/voice.wav")
TOTAL=$(python3 -c "print($INTRO+$VDUR+2+$FADE)")

# --- 2. BGMをつなぎ目なく長くする（3秒ずつ重ねてつなぐ） ---
BDUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$BGM")
python3 - "$BGM" "$BDUR" "$TOTAL" "$W/bed.wav" <<'PY'
import math, subprocess, sys
bgm, bdur, total, out = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
seg = bdur - 3.5            # 曲の終わりの弱まる部分は使わない
xf = 3.0
n = max(1, math.ceil((total - xf) / (seg - xf)) + 1)
args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
for _ in range(n):
    args += ["-i", bgm]
f = [f"[{i}:a]atrim=0:{seg},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo[s{i}]" for i in range(n)]
prev = "s0"
for i in range(1, n):
    f.append(f"[{prev}][s{i}]acrossfade=d={xf}:c1=tri:c2=tri[x{i}]")
    prev = f"x{i}"
f.append(f"[{prev}]atrim=0:{total},loudnorm=I=-16:TP=-2[out]")
args += ["-filter_complex", ";".join(f), "-map", "[out]", out]
subprocess.run(args, check=True)
PY

# --- 3. まぜる ---
E=$(python3 -c "print($INTRO+$VDUR)")
VOL="if(lt(t,$INTRO-1),1,if(lt(t,$INTRO+1),1-(t-($INTRO-1))/2*(1-$BED),if(lt(t,$E),$BED,if(lt(t,$E+2),$BED+(t-$E)/2*($OUTRO_UP-$BED),$OUTRO_UP))))"
ffmpeg -hide_banner -loglevel error -y -i "$W/bed.wav" -i "$W/voice.wav" -filter_complex \
 "[0:a]volume='$VOL':eval=frame,afade=t=in:d=1.5,afade=t=out:st=$(python3 -c "print($E+2)"):d=$FADE[b0];\
  [1:a]adelay=${INTRO}s:all=1,aformat=channel_layouts=stereo,asplit[v][sc];\
  [b0][sc]sidechaincompress=threshold=0.015:ratio=5:attack=30:release=600:knee=4[b];\
  [b][v]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.89:level=false[m]" \
 -map "[m]" -ar 44100 -c:a libmp3lame -b:a 192k -id3v2_version 3 "$OUT"

echo "できあがり: $OUT"
ffmpeg -hide_banner -nostats -i "$OUT" -af loudnorm=print_format=summary -f null - 2>&1 | grep -E "Input (Integrated|True Peak)"
