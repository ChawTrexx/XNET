Step 1: Storage, Update & FFmpeg install

```bash
termux-setup-storage
pkg update && pkg upgrade -y
pkg install ffmpeg -y
```

Step 2: con script banayein
Yeh raha complete updated script — hin, eng, aur naya split mode sab support karta hai:

```bash
cat << 'EOF' > ~/con
#!/data/data/com.termux/files/usr/bin/bash

# ─── Colors ───
NC='\033[0m'; BOLD='\033[1m'; DIM='\033[2m'
CYAN='\033[36m'; GREEN='\033[32m'; YELLOW='\033[33m'
RED='\033[31m'; MAG='\033[35m'

# ─── Helpers ───
fmt_time() {
  local s=${1:-0}
  printf "%02d:%02d:%02d" $((s/3600)) $(((s%3600)/60)) $((s%60))
}

fmt_size() {
  awk -v b="${1:-0}" 'BEGIN {
    if (b >= 1073741824) printf "%.2f GB", b/1073741824
    else if (b >= 1048576) printf "%.1f MB", b/1048576
    else if (b >= 1024) printf "%d KB", b/1024
    else printf "%d B", b
  }'
}

usage() {
  echo
  echo -e "  ${CYAN}${BOLD}◆  VIDEO CONVERTER  ◆${NC}"
  echo -e "  ${DIM}───────────────────────────────────────${NC}"
  echo
  echo -e "  ${BOLD}con hin${NC}   <file.mkv>           ${DIM}→ Hindi audio, 360p${NC}"
  echo -e "  ${BOLD}con eng${NC}   <file.mkv>           ${DIM}→ English audio, 360p${NC}"
  echo -e "  ${BOLD}con split${NC} <file.mkv> [N]       ${DIM}→ Split into N eps (12)${NC}"
  echo -e "  ${BOLD}con split hin${NC} <file.mkv> [N]   ${DIM}→ Split with Hindi audio${NC}"
  echo -e "  ${BOLD}con split eng${NC} <file.mkv> [N]   ${DIM}→ Split with English audio${NC}"
  echo
  exit 1
}

# ─── Parse arguments ───
[ $# -lt 2 ] && usage
mode="${1,,}"
lang=""
parts=12
input=""

case "$mode" in
  hin|hindi|hi)
    lang="hin"; input="$2" ;;
  eng|english|en)
    lang="eng"; input="$2" ;;
  split)
    shift
    sublang="${1,,}"
    case "$sublang" in
      hin|hindi|hi)  lang="hin"; shift; input="$1"; shift ;;
      eng|english|en) lang="eng"; shift; input="$1"; shift ;;
      *)             lang="";   input="$1"; shift ;;
    esac
    if [ -n "${1:-}" ] && [[ "$1" =~ ^[0-9]+$ ]]; then
      parts="$1"
    fi
    ;;
  *)
    usage ;;
esac

# ─── Resolve input path ───
if [[ "$input" == /* ]]; then
  in_file="$input"
elif [ -f "/storage/emulated/0/Download/$input" ]; then
  in_file="/storage/emulated/0/Download/$input"
else
  echo -e "${RED}✗ File not found:${NC} $input"
  exit 1
fi

[ ! -f "$in_file" ] && { echo -e "${RED}✗ File not found:${NC} $in_file"; exit 1; }

name=$(basename "$in_file" .mkv)

# ─── Probe ───
duration=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$in_file" 2>/dev/null)
duration=${duration%.*}; [ -z "$duration" ] && duration=0
res=$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "$in_file" 2>/dev/null)
[ -z "$res" ] && res="?"
in_size=$(stat -c%s "$in_file" 2>/dev/null || echo 0)
audio_count=$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$in_file" 2>/dev/null | grep -c .)

# ─── Audio selection ───
if [ "$audio_count" -eq 0 ]; then
  map_audio_arg=""
  audio_status="${YELLOW}⚠  No audio stream${NC}"
else
  case "$lang" in
    hin) pattern="hin|hi|hindi"; target="HINDI" ;;
    eng) pattern="eng|en|english"; target="ENGLISH" ;;
    *)   pattern=""; target="" ;;
  esac

  if [ -n "$pattern" ]; then
    stream_id=$(ffprobe -v error -select_streams a \
      -show_entries stream=index:stream_tags=language -of csv=p=0 "$in_file" 2>/dev/null \
      | awk -F',' -v pat="^($pattern)$" 'tolower($2) ~ pat {print $1; exit}')
    if [ -n "$stream_id" ]; then
      map_audio_arg="-map 0:$stream_id"
      audio_status="${GREEN}✓  $target audio  (stream $stream_id)${NC}"
    else
      map_audio_arg="-map 0:a:0"
      audio_status="${YELLOW}⚠  $target tag missing → first audio${NC}"
    fi
  else
    map_audio_arg="-map 0:a:0"
    audio_status="${GREEN}✓  First audio track${NC}"
  fi
fi

# ─── Prepare output ───
if [ "$mode" = "split" ]; then
  # Guard: short video
  if [ "$duration" -gt 0 ] && [ "$duration" -lt $((parts * 2)) ]; then
    new_parts=$(( duration / 2 ))
    [ "$new_parts" -lt 1 ] && new_parts=1
    echo -e "${YELLOW}⚠  Duration too short for $parts parts → using $new_parts${NC}"
    parts=$new_parts
  fi
  seg_time=$(( duration / parts ))
  [ "$seg_time" -lt 1 ] && seg_time=1

  folder="/storage/emulated/0/Download/Split Episodes/${name}"
  mkdir -p "$folder"
  output_pattern="${folder}/${name}_ep%02d.mp4"
  title="SPLIT into ${parts} episodes"
else
  if [ "$lang" = "hin" ]; then
    folder="/storage/emulated/0/Download/Convert Hindi"
  else
    folder="/storage/emulated/0/Download/Convert Eng"
  fi
  mkdir -p "$folder"
  out_file="${folder}/${name}.mp4"
  title="CONVERT → 360p MP4"
fi

# ─── Header ───
clear 2>/dev/null || true
echo
echo -e "  ${CYAN}${BOLD}◆  VIDEO CONVERTER  ◆${NC}"
echo -e "  ${DIM}───────────────────────────────────────${NC}"
echo
echo -e "  ${DIM}Mode   ${NC} ${BOLD}${title}${NC}"
echo -e "  ${DIM}File   ${NC} ${BOLD}${name}.mkv${NC}"
echo -e "  ${DIM}Size   ${NC} $(fmt_size $in_size)"
echo -e "  ${DIM}Length ${NC} $(fmt_time $duration)"
echo -e "  ${DIM}Source ${NC} ${res}"
if [ "$mode" = "split" ]; then
  echo -e "  ${DIM}Each   ${NC} ~$(fmt_time $seg_time)  ${DIM}× ${parts} episodes${NC}"
fi
echo -e "  ${DIM}Audio  ${NC} $audio_status"
echo -e "  ${DIM}Output ${NC} ${folder}"
echo

# ─── Progress setup ───
log=$(mktemp)
errlog=$(mktemp)
ff_pid=""

cleanup() {
  [ -n "$ff_pid" ] && kill -0 $ff_pid 2>/dev/null && kill $ff_pid 2>/dev/null
  printf '\033[?25h'
  rm -f "$log" "$errlog"
}
trap cleanup EXIT INT TERM
printf '\033[?25l'

# ─── Run ffmpeg ───
if [ "$mode" = "split" ]; then
  ffmpeg -y -i "$in_file" -map 0:v:0 $map_audio_arg \
    -vf "scale=-2:360" -c:v libx264 -preset veryfast -crf 25 \
    -c:a aac -b:a 96k \
    -f segment -segment_time "$seg_time" -reset_timestamps 1 \
    -force_key_frames "expr:gte(t,n_forced*$seg_time)" \
    -progress "$log" -nostats -loglevel error \
    "$output_pattern" >/dev/null 2>"$errlog" &
else
  ffmpeg -y -i "$in_file" -map 0:v:0 $map_audio_arg \
    -vf "scale=-2:360" -c:v libx264 -preset veryfast -crf 25 \
    -c:a aac -b:a 96k \
    -progress "$log" -nostats -loglevel error \
    "$out_file" >/dev/null 2>"$errlog" &
fi
ff_pid=$!

# ─── Progress loop ───
BAR_W=32
SPIN=('⠋' '⠙' '⠹' '⠸' '⠼' '⠴' '⠦' '⠧' '⠇' '⠏')
spidx=0
start=$(date +%s)
line_drawn=0

while kill -0 $ff_pid 2>/dev/null; do
  spidx=$(( (spidx + 1) % 10 ))
  out_us=$(grep '^out_time_us=' "$log" 2>/dev/null | tail -1 | cut -d= -f2)
  speed=$(grep '^speed=' "$log" 2>/dev/null | tail -1 | cut -d= -f2 | tr -d ' ')
  [ -z "$out_us" ] && out_us=0
  cur=$((out_us / 1000000))

  if [ "$duration" -gt 0 ]; then
    pct=$((cur * 100 / duration))
  else
    pct=0
  fi
  [ "$pct" -gt 100 ] && pct=100
  [ "$pct" -lt 0 ] && pct=0

  filled=$((pct * BAR_W / 100))
  empty=$((BAR_W - filled))
  bar=""
  for ((i=0;i<filled;i++)); do bar+="█"; done
  for ((i=0;i<empty;i++)); do bar+="░"; done

  if [ $pct -ge 90 ]; then bcolor=$GREEN
  elif [ $pct -ge 50 ]; then bcolor=$CYAN
  else bcolor=$YELLOW; fi

  if [ "$pct" -gt 0 ]; then
    el=$(( $(date +%s) - start ))
    rem=$(( el * (100 - pct) / pct ))
    [ "$rem" -lt 0 ] && rem=0
    eta=$(fmt_time $rem)
  else
    eta="--:--:--"
  fi
  [ -z "$speed" ] && speed="--"

  ep_info=""
  if [ "$mode" = "split" ] && [ "$duration" -gt 0 ] && [ "$seg_time" -gt 0 ]; then
    ep_now=$(( cur / seg_time + 1 ))
    [ "$ep_now" -gt "$parts" ] && ep_now=$parts
    ep_info="  ${DIM}Ep ${ep_now}/${parts}${NC}"
  fi

  [ $line_drawn -eq 1 ] && printf "\033[1A\r"
  printf "  ${bcolor}[${bar}]${NC} ${BOLD}%3d%%${NC}  ${MAG}⚡ %-5s${NC}  ${DIM}⏱ %s${NC}  ${CYAN}%s${NC}%b\n" \
    "$pct" "$speed" "$eta" "${SPIN[$spidx]}" "$ep_info"
  line_drawn=1
  sleep 0.3
done

wait $ff_pid
rc=$?
printf '\033[?25h'
echo

# ─── Result ───
if [ $rc -eq 0 ]; then
  elapsed=$(( $(date +%s) - start ))
  echo -e "  ${GREEN}${BOLD}✅  COMPLETE${NC}"
  echo -e "  ${DIM}───────────────────────────────────────${NC}"
  echo

  if [ "$mode" = "split" ]; then
    ep_count=0; total_size=0
    for f in "${folder}/${name}_ep"*.mp4; do
      if [ -f "$f" ]; then
        ep_count=$((ep_count + 1))
        total_size=$((total_size + $(stat -c%s "$f" 2>/dev/null || echo 0)))
      fi
    done
    echo -e "  ${DIM}Episodes${NC} ${BOLD}${ep_count}${NC} files created"
    echo -e "  ${DIM}Total   ${NC} $(fmt_size $total_size)  ${DIM}(from $(fmt_size $in_size))${NC}"
    echo -e "  ${DIM}Time    ${NC} $(fmt_time $elapsed)"
    echo -e "  ${DIM}Folder  ${NC} ${folder}"
  else
    out_size=$(stat -c%s "$out_file" 2>/dev/null || echo 0)
    ratio=$(awk -v a="$in_size" -v b="$out_size" 'BEGIN { if (a>0) printf "%.0f", (b*100/a); else print 0 }')
    echo -e "  ${DIM}Output ${NC} ${out_file}"
    echo -e "  ${DIM}Size   ${NC} $(fmt_size $out_size)  ${DIM}(from $(fmt_size $in_size) → ${ratio}%)${NC}"
    echo -e "  ${DIM}Time   ${NC} $(fmt_time $elapsed)"
  fi
  echo
else
  echo -e "  ${RED}${BOLD}❌  FAILED${NC} (code $rc)"
  if [ -s "$errlog" ]; then
    echo
    echo -e "  ${DIM}Error:${NC}"
    tail -5 "$errlog" | sed 's/^/    /'
  fi
  echo
  exit 1
fi

rm -f "$log" "$errlog"
trap - EXIT INT TERM
EOF

chmod +x ~/con
mv -f ~/con /data/data/com.termux/files/usr/bin/con
echo "✅ con update ho gaya!"
```

Commands:

1. Normal convert (same as before)

```bash
con hin Movie.mkv     # Hindi audio → Convert Hindi/Movie.mp4
con eng Movie.mkv     # English audio → Convert Eng/Movie.mp4
```

2. Split into 12 episodes (default)

```bash
con split Movie.mkv
```

Output: /storage/emulated/0/Download/Split Episodes/Movie/Movie_ep01.mp4 ... Movie_ep12.mp4

3. Split with custom count

```bash
con split Movie.mkv 8      # 8 episodes
con split Movie.mkv 20     # 20 episodes
```

4. Split with language selection

```bash
con split hin Movie.mkv    # Hindi audio, 12 episodes
con split eng Movie.mkv    # English audio, 12 episodes
con split hin Movie.mkv 6  # Hindi audio, 6 episodes
```

Split mode output preview:

```
  ◆  VIDEO CONVERTER  ◆
  ───────────────────────────────────────

  Mode   SPLIT into 12 episodes
  File   Long Movie.mkv
  Size   2.15 GB
  Length 02:05:00
  Source 1920x1080
  Each   ~00:10:25  × 12 episodes
  Audio  ✓  First audio track
  Output /storage/emulated/0/Download/Split Episodes/Long Movie

  [███████████░░░░░░░░░░░░░░░░░░░░░░]  34%  ⚡ 2.6x   ⏱ 00:08:12  ⠹   Ep 5/12
```

Split completion summary:

```
  ✅  COMPLETE
  ───────────────────────────────────────

  Episodes 12 files created
  Total    428.3 MB  (from 2.15 GB)
  Time     00:38:47
  Folder   /storage/emulated/0/Download/Split Episodes/Long Movie
```

Key features:

Feature Detail
🎬 3 modes hin, eng, split — sab ek command me
✂️ Smart split Equal-length parts, keyframe-aligned cuts
📺 Live episode Ep 5/12 dikhta hai split ke dauran
🎵 Audio pick Split me Hindi/English/first choose kar sakte ho
📁 Organized Har movie ka apna folder, numbered episodes
🛡️ Short video guard Bahut chhota file ho to auto-adjust
⚡ Same speed Single-pass encode = fast
🎨 One UI Sab modes me same progress bar, ETA, speed

Note: Split ke liye ffmpeg segment muxer use hota hai — yeh single pass me sab episodes banata hai, isliye speed aur quality dono achhi rehti hai. Episodes ki exact count ±1 ho sakti hai agar keyframe boundary edge case ho, but generally exact parts bante hain.
