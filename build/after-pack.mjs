import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { lstat, open, readdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const MACHO_MAGICS = new Set([
  0xFEEDFACE,
  0xCEFAEDFE,
  0xFEEDFACF,
  0xCFFAEDFE,
  0xCAFEBABE,
  0xBEBAFECA,
])

async function isMachOFile(filePath) {
  let handle
  try {
    handle = await open(filePath, 'r')
    const buffer = Buffer.alloc(4)
    const { bytesRead } = await handle.read(buffer, 0, 4, 0)
    if (bytesRead < 4)
      return false
    return MACHO_MAGICS.has(buffer.readUInt32BE(0))
  }
  catch {
    return false
  }
  finally {
    await handle?.close()
  }
}

async function collectSignTargets(dirPath) {
  const targets = []
  const entries = await readdir(dirPath)
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry)
    const stat = await lstat(fullPath)
    if (stat.isSymbolicLink())
      continue

    if (stat.isDirectory()) {
      targets.push(...await collectSignTargets(fullPath))
      const ext = path.extname(fullPath)
      if (ext === '.app' || ext === '.framework')
        targets.push(fullPath)
    }
    else if (stat.isFile() && await isMachOFile(fullPath)) {
      targets.push(fullPath)
    }
  }
  return targets
}

/**
 * Fallback ad-hoc signing for macOS builds when no Apple Developer ID certificate
 * is configured (e.g. `CSC_IDENTITY_AUTO_DISCOVERY=false` or local `pnpm dist`
 * without a signing certificate).
 *
 * Without re-signing after `electron-builder` modifies `Info.plist`, replaces
 * `icon.icns`, adds `app.asar`, and prunes `.lproj` locales, Electron's upstream
 * `linker-signed` signature fails `codesign --verify` with
 * "code has no resources but signature indicates they must be present".
 *
 * When a real Developer ID certificate IS available in the keychain or via
 * `CSC_LINK`, `electron-builder`'s own `signApp` step runs right after
 * `afterPack` and signs with `--force` (replacing any ad-hoc signature).
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin' || process.platform !== 'darwin')
    return

  // Skip when CI is signing with an imported Developer ID certificate or when
  // electron-builder itself is explicitly configured for ad-hoc signing (`identity: '-'`).
  if (process.env.CSC_LINK || context.packager.platformSpecificBuildOptions.identity === '-')
    return

  const appName = `${context.packager.appInfo.productFilename}.app`
  const appPath = path.join(context.appOutDir, appName)
  const entitlementsPath = path.resolve(context.packager.projectDir, 'build/entitlements.mac.plist')

  const signTargets = await collectSignTargets(path.join(appPath, 'Contents'))
  signTargets.sort((a, b) => b.split(path.sep).length - a.split(path.sep).length)
  signTargets.push(appPath)

  for (const target of signTargets) {
    await execFileAsync('codesign', [
      '--force',
      '--sign',
      '-',
      '--options',
      'runtime',
      '--entitlements',
      entitlementsPath,
      target,
    ])
  }

  await execFileAsync('codesign', [
    '--verify',
    '--deep',
    '--strict',
    '--verbose=2',
    appPath,
  ])
}
