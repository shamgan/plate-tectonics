#!/bin/sh
# Regenerates everything in assets/gen and the contact sheets in shots/. About 8 minutes of CPU time, so 4 to 5 minutes on two free cores.
# Needs gcc, node, python3 with numpy and OpenCV. Options: make.sh relief | materials | sheet  (default: all)
set -eu
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); out="$root/assets/gen"; what=${1:-all}
work=${GEN_WORK:-$(mktemp -d)}; mkdir -p "$work" "$out" "$root/shots"
[ -n "${GEN_WORK:-}" ] || trap 'rm -rf "$work"' EXIT
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
cc="gcc -O3 -march=native -ffast-math -Wall -Wextra -Wno-misleading-indentation -Wno-parentheses"
$cc -o "$work/relief" "$here/relief.c" "$here/lem.c" -lm
$cc -o "$work/relief_encode" "$here/relief_encode.c"
$cc -o "$work/quilt" "$here/quilt.c"
$cc -o "$work/preview" "$here/preview.c" -lm
{
  case $what in all|relief) for n in range desert plateau arc hills abyssal rift pillow; do
    echo "'$work/relief' $n '$work/$n' 2>/dev/null && python3 '$here/pack_relief.py' '$work' '$out' $n"; done;; esac
  case $what in all|materials)
    for g in "granite_strata basement" "peridotite cliff" "asthenosphere basalt" "scree soil_grass lava_crust" "dry_soil sand seabed_mud snow"; do
      echo "python3 '$here/materials.py' '$root/assets/photo' '$work' '$out' $g"; done
    echo "python3 '$here/fields.py' '$out'";; esac
} | xargs -P "$(nproc)" -d '\n' -n 1 sh -c 'eval "$1"' sh
python3 "$here/sheet.py" "$out" "$work" "$root/shots"
du -cb "$out"/* | tail -1
