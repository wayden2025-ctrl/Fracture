#!/bin/zsh
# Three groups at a time, each with a time limit. A group that runs out of time is stopped with everything it started.
out=$(mktemp -d)
room() { npx vitest run --reporter=verbose tests/room.test.ts -t "$1" > "$out/room_${${1// /_}//./}.log" 2>&1 || echo "FAILED: room $1" >> $out/failed }
web() { npx vitest run --reporter=verbose tests/web.test.ts -t "$1" > "$out/web_${1%% *}.log" 2>&1 || echo "FAILED: web $1" >> $out/failed }
run() { perl -e 'my $p = fork; if (!$p) { setpgrp; exec @ARGV } $SIG{ALRM} = sub { kill -9, $p }; alarm 170; waitpid $p, 0; exit($? ? 1 : 0)' ./node_modules/.bin/vitest run --reporter=verbose --exclude tests/snap.test.ts --exclude tests/slice.test.ts --exclude tests/ways.test.ts --exclude tests/brace.test.ts --exclude tests/room.test.ts --exclude tests/web.test.ts -t "$1" > "$out/${${1// /_}//./}.log" 2>&1 || echo "FAILED: $1" >> $out/failed }
(npx vitest run --reporter=verbose tests/ready.test.ts tests/check.test.ts tests/lay.test.ts tests/smooth.test.ts tests/slice.test.ts tests/rise.test.ts tests/pull.test.ts tests/brace.test.ts > "$out/lay.log" 2>&1 || echo "FAILED: lay" >> $out/failed; run beam; run "fast cube"; run "sample parts Coat hook"; run "page and"; run "real printed"; run "S hook"; run "Drive arm"; room "fixes stay inside"; web "Drive arm") &
(npx vitest run --reporter=verbose tests/ways.test.ts > "$out/ways.log" 2>&1 || echo "FAILED: ways" >> $out/failed; run "sample parts Shelf bracket"; run "Pull link"; run "new study options"; run "base of a post"; room "must not change"; room "in the way"; web "Coat hook|Shelf bracket") &
(npx vitest run --reporter=verbose tests/snap.test.ts > "$out/snap.log" 2>&1 || echo "FAILED: snap" >> $out/failed; run "least plastic. Coat hook"; run "least plastic. Shelf bracket"; run "far past its limit"; run "a complex arm"; room "nothing goes in front"; web "Pull link|S hook|sticks out") & wait
for f in $out/*.log; do echo "#### ${f:t:r}"; grep -vE "^$|^stdout|↓|^ RUN|Start at" $f | head -${1:-45}; done
[[ -f $out/failed ]] && { cat $out/failed; exit 1 } || echo "All groups passed"
