/**
 * 鲸鱼图标的绝对路径。
 *
 * 系统通知只吃位图，所以 SVG 用不了：包内 `assets/` 放了两张 PNG。
 * 路径由模块自身位置推导，插件装在哪个目录都对。
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 包内的 `assets` 目录（本模块位于 `src/notify/`）。 */
export const ASSET_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets')

/** 黑色鲸鱼：在浅色通知背景上读得清。 */
export const ICON_ON_LIGHT = join(ASSET_DIR, 'logo-black.png')

/** 白色鲸鱼：在深色通知背景上读得清。 */
export const ICON_ON_DARK = join(ASSET_DIR, 'logo-white.png')
