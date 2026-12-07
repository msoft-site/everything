#!/bin/bash
# ==============================================================================
# Build macOS DMG Installer (Apple Silicon ARM64 only)
# Usage: ./scripts/desktop/build-dmg.sh <app_name|all-in-one|all> [sign_identity]
# Example: ./scripts/desktop/build-dmg.sh spreadsheet
# ==============================================================================

set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$DIR"

APP_NAME="$1"
SIGN_IDENTITY="$2"

if [ -z "$APP_NAME" ]; then
  echo "=========================================================="
  echo "      Everything macOS DMG (Apple Silicon) 构建工具       "
  echo "=========================================================="
  echo "用法: ./scripts/desktop/build-dmg.sh <应用名称|all-in-one|all> [签名证书]"
  echo "例如:"
  echo "  ./scripts/desktop/build-dmg.sh spreadsheet    # 电子表格"
  echo "  ./scripts/desktop/build-dmg.sh documents      # 文档编辑器"
  echo "  ./scripts/desktop/build-dmg.sh photo-studio   # 图像工作室"
  echo "  ./scripts/desktop/build-dmg.sh all-in-one     # 构建包含所有 51 款软件的整合中心"
  echo "  ./scripts/desktop/build-dmg.sh all            # 批量构建全部 51 款独立应用 + 整合中心"
  echo "=========================================================="
  exit 1
fi

SIGN_ARG=""
if [ -n "$SIGN_IDENTITY" ]; then
  SIGN_ARG="--sign \"$SIGN_IDENTITY\""
fi

if [ "$APP_NAME" = "all" ]; then
  eval node "$DIR/scripts/desktop/build-all.mjs" --platform mac $SIGN_ARG
else
  eval node "$DIR/scripts/desktop/build-app.mjs" --app "$APP_NAME" --platform mac $SIGN_ARG
fi
