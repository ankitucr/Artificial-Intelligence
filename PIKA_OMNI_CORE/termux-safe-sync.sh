#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

TARGET_BRANCH="pika-omni-offline-evolution"
CORE_DIR="${PIKA_CORE_DIR:-$(cd "$(dirname "$0")" && pwd)}"
CORE_DIR="$(cd "$CORE_DIR" && pwd)"
REPO_ROOT="$(git -C "$CORE_DIR" rev-parse --show-toplevel)"
LOCAL_STATE="pika/data/learning_engine.json"

cd "$REPO_ROOT"
echo "[PIKA SYNC] Repository: $REPO_ROOT"
echo "[PIKA SYNC] Target branch: $TARGET_BRANCH"

git fetch origin "$TARGET_BRANCH"

STASH_REF=""
if [[ -n "$(git status --porcelain)" ]]; then
    echo "[PIKA SYNC] Local changes detected. Creating a safety stash (including untracked files)."
    PREVIOUS_STASH="$(git rev-parse -q --verify refs/stash || true)"
    git stash push --include-untracked -m "PIKA Termux safe sync $(date +%Y%m%d-%H%M%S)"
    STASH_REF="$(git rev-parse -q --verify refs/stash || true)"
    if [[ -z "$STASH_REF" || "$STASH_REF" == "$PREVIOUS_STASH" ]]; then
        echo "[PIKA SYNC][ERROR] Could not verify the local safety stash. Stopping before branch update."
        exit 1
    fi
    echo "[PIKA SYNC] Backup saved as stash: $STASH_REF"
else
    echo "[PIKA SYNC] Working tree is clean."
fi

CURRENT_BRANCH="$(git branch --show-current)"
if [[ "$CURRENT_BRANCH" != "$TARGET_BRANCH" ]]; then
    if git show-ref --verify --quiet "refs/heads/$TARGET_BRANCH"; then
        git switch "$TARGET_BRANCH"
    else
        git switch --track -c "$TARGET_BRANCH" "origin/$TARGET_BRANCH"
    fi
fi

echo "[PIKA SYNC] Fast-forwarding to origin/$TARGET_BRANCH"
git merge --ff-only "origin/$TARGET_BRANCH"

if [[ -n "$STASH_REF" ]] && git cat-file -e "$STASH_REF:$LOCAL_STATE" 2>/dev/null; then
    echo "[PIKA SYNC] Restoring local learning state: $LOCAL_STATE"
    git restore --source="$STASH_REF" --worktree -- "$LOCAL_STATE"
    echo "[PIKA SYNC] Learning state restored. Original full backup remains in git stash."
fi

echo
echo "[PIKA SYNC] Current commit: $(git rev-parse --short HEAD)"
echo "[PIKA SYNC] Checking offline modules..."
cd "$CORE_DIR"
npm run check:offline

echo
echo "[PIKA SYNC] Running offline tests..."
npm run test:offline

echo
echo "[PIKA SYNC] SUCCESS. Latest code is installed and offline tests passed."
if [[ -n "$STASH_REF" ]]; then
    echo "[PIKA SYNC] Local backup retained. Inspect with: git stash list"
    echo "[PIKA SYNC] Do not run 'git stash pop' blindly; package-lock was intentionally kept on the updated branch."
fi
