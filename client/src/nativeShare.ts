import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform()
}

export async function shareNativeText(title: string, text: string): Promise<void> {
  await Share.share({ title, text, dialogTitle: title })
}

export async function shareNativeFile(options: {
  filename: string
  data: string
  encoding: 'base64' | 'utf8'
  title: string
  text: string
}): Promise<void> {
  const path = `matchday-share/${Date.now()}-${options.filename}`
  const file = await Filesystem.writeFile({
    path,
    data: options.data,
    directory: Directory.Cache,
    recursive: true,
    ...(options.encoding === 'utf8' ? { encoding: Encoding.UTF8 } : {}),
  })

  try {
    await Share.share({
      title: options.title,
      text: options.text,
      files: [file.uri],
      dialogTitle: options.title,
    })
  } finally {
    await Filesystem.deleteFile({ path, directory: Directory.Cache })
  }
}
