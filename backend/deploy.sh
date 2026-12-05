#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

if [[ -z "${GEMINI_API_KEY:-}" || -z "${APP_AUTH_HASH:-}" ]]; then
  echo "Error: GEMINI_API_KEY and APP_AUTH_HASH must be set in environment or $ENV_FILE" >&2
  exit 1
fi

PROJECT_ID="${GCP_PROJECT:-chess-for-kiddos}"
REGION="${GCP_REGION:-us-central1}"

if [[ "$#" -gt 0 ]]; then
  FUNCTIONS=("$@")
else
  FUNCTIONS=(ai-move hint puzzle teach)
fi

for fn in "${FUNCTIONS[@]}"; do
  if [[ ! -d "$ROOT_DIR/backend/$fn" ]]; then
    echo "Error: Unknown function '$fn' (missing $ROOT_DIR/backend/$fn)" >&2
    exit 1
  fi
done

ensure_public_invoker() {
  local fn="$1"
  if ! gcloud functions get-iam-policy "$fn" \
    --project="$PROJECT_ID" \
    --region="$REGION" \
    --format="value(bindings.members)" 2>/dev/null | grep -q 'allUsers'; then
    echo "Adding allUsers invoker binding for $fn..."
    gcloud functions add-iam-policy-binding "$fn" \
      --project="$PROJECT_ID" \
      --region="$REGION" \
      --member=allUsers \
      --role=roles/cloudfunctions.invoker \
      --quiet >/dev/null
  fi
}

cleanup_images() {
  echo "Cleaning up old & cache Artifact Registry images in ${REGION}-docker.pkg.dev/${PROJECT_ID}..."
  local gcf_repo="${REGION}-docker.pkg.dev/${PROJECT_ID}/gcf-artifacts"
  local rows
  rows=$(gcloud artifacts docker images list "$gcf_repo" \
    --project="$PROJECT_ID" \
    --include-tags \
    --format="value[separator='|'](package,version,tags)" 2>/dev/null | sort -u || true)

  while IFS='|' read -r pkg digest tags; do
    [[ -z "$pkg" || -z "$digest" ]] && continue
    local norm_tags=",${tags//;/,},"
    if [[ "$pkg" == */cache ]] || [[ "$norm_tags" != *",latest,"* ]]; then
      echo "  Deleting ${pkg}@${digest} (tags: ${tags:-none})"
      gcloud artifacts docker images delete "${pkg}@${digest}" \
        --project="$PROJECT_ID" \
        --delete-tags \
        --quiet
    else
      echo "  Keeping active image ${pkg}@${digest} (tags: ${tags})"
    fi
  done <<< "$rows"

  local cr_repo="${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy"
  local cr_images
  cr_images=$(gcloud artifacts docker images list "$cr_repo" \
    --project="$PROJECT_ID" \
    --include-tags \
    --format="value[separator='@'](package,version)" 2>/dev/null | sort -u || true)
  while IFS= read -r img; do
    [[ -z "$img" ]] && continue
    echo "  Deleting unused ${img}"
    gcloud artifacts docker images delete "$img" \
      --project="$PROJECT_ID" \
      --delete-tags \
      --quiet
  done <<< "$cr_images"

  echo "Remaining Artifact Registry images in gcf-artifacts:"
  gcloud artifacts docker images list "$gcf_repo" \
    --project="$PROJECT_ID" \
    --include-tags \
    --format="table(package,version,tags)"
}

for fn in "${FUNCTIONS[@]}"; do
  echo "Deploying $fn to project=$PROJECT_ID region=$REGION..."
  gcloud functions deploy "$fn" \
    --project="$PROJECT_ID" \
    --no-gen2 \
    --region="$REGION" \
    --runtime=nodejs22 \
    --source="$ROOT_DIR/backend/$fn" \
    --entry-point="$fn" \
    --trigger-http \
    --allow-unauthenticated \
    --max-instances=2 \
    --set-env-vars="GEMINI_API_KEY=$GEMINI_API_KEY,APP_AUTH_HASH=$APP_AUTH_HASH" \
    --format="value(name,status,httpsTrigger.url)"
  ensure_public_invoker "$fn"
done

cleanup_images
echo "Deployment and image cleanup complete."
