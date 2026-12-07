#!/bin/bash
# ==============================================================================
# Build Windows EXE Installer (64-bit x64 only, no 32-bit legacy)
# Usage: ./scripts/desktop/build-exe.sh <app_name|all-in-one|all>
# Example: ./scripts/desktop/build-exe.sh spreadsheet
# ==============================================================================

set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$DIR"

APP_NAME="$1"

if [ -z "$APP_NAME" ]; then
  echo "=========================================================="
  echo "      Everything Windows EXE (64位 x64) 构建工具         "
  echo "=========================================================="
  echo "用法: ./scripts/desktop/build-exe.sh <应用名称|all-in-one|all>"
  echo "例如:"
  echo "  ./scripts/desktop/build-exe.sh spreadsheet    # 电子表格"
  echo "  ./scripts/desktop/build-exe.sh documents      # 文档编辑器"
  echo "  ./scripts/desktop/build-exe.sh photo-studio   # 图像工作室"
  echo "  ./scripts/desktop/build-exe.sh all-in-one     # 构建包含所有 51 款软件的整合中心"
  echo "  ./scripts/desktop/build-exe.sh all            # 批量构建全部 51 款独立应用 + 整合中心"
  echo "=========================================================="
  exit 1
fi

if [ "$APP_NAME" = "all" ]; then
  node "$DIR/scripts/desktop/build-all.mjs" --platform win
else
  node "$DIR/scripts/desktop/build-app.mjs" --app "$APP_NAME" --platform win
fi
