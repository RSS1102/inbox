import { readFile, stat, writeFile } from 'node:fs/promises'
import process from 'node:process'
import { Arch, build, Platform } from 'electron-builder'
import { parse, stringify } from 'yaml'

async function readIndex(os, arch, version, name) {
  const index = os === 'win'
    ? 'latest.yml'
    : arch === 'arm64'
      ? 'latest-linux-arm64.yml'
      : 'latest-linux.yml'
  const metadata = parse(await readFile(`release/${index}`, 'utf8'))
  const extensions = os === 'win'
    ? ['exe']
    : ['AppImage', 'deb', 'rpm']
  for (const ext of extensions) {
    const file = `${name}.${ext}`
    const entry = metadata.files.find(item => item.url === file)
    if (metadata.version !== version || !entry?.sha512 || !(await stat(`release/${file}`)).size)
      throw new Error(`Invalid ${index} entry for ${file}`)
  }
  return metadata
}

async function main() {
  const os = process.argv[2]
  if (os !== 'win' && os !== 'linux')
    throw new Error('Expected win or linux')

  const platform = os === 'win'
    ? Platform.WINDOWS
    : Platform.LINUX
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  const windowsFiles = []
  let windowsIndex

  // msiWrapped processes only one architecture per invocation. WiX builds an
  // x64 wrapper even on ARM64, so bind the EXE name to the payload architecture.
  for (const arch of ['x64', 'arm64']) {
    const name = `Inbox-${version}-${os}-${arch}`
    await build({
      targets: platform.createTarget(null, Arch[arch]),
      // The builder reads electron-builder.yml itself. Passing it twice duplicates extraResources.
      config: {
        [os]: { artifactName: `${name}.\${ext}` },
      },
      publish: 'never',
    })

    const metadata = await readIndex(os, arch, version, name)
    if (os === 'win') {
      await stat(`release/${name}.msi`)
      await stat(`release/${name}.exe.blockmap`)
      windowsIndex ??= metadata
      windowsFiles.push(...metadata.files)
    }
  }

  // Both architectures use the same GitHub channel. Keep legacy path/sha512 on x64.
  if (windowsIndex)
    await writeFile('release/latest.yml', stringify({ ...windowsIndex, files: windowsFiles }))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
