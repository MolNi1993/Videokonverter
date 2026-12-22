/*
 * electron-builder afterPack hook: writes icon and version information into the Windows .exe
 * with resedit (pure JavaScript – works when building on Linux without Wine).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as ResEdit from 'resedit';
import * as PELibrary from 'pe-library';

export default async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const root = context.packager.projectDir;
  const appInfo = context.packager.appInfo;
  const exe = path.join(context.appOutDir, `${appInfo.productFilename}.exe`);
  const data = fs.readFileSync(exe);
  const pe = PELibrary.NtExecutable.from(data, { ignoreCert: true });
  const res = PELibrary.NtExecutableResource.from(pe);
  const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(root, 'resources', 'icon.ico')));
  const iconGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = iconGroups.length ? iconGroups[0].id : 1;
  const lang = iconGroups.length ? iconGroups[0].lang : 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, ico.icons.map((i) => i.data));
  const versions = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  const vi = versions.length ? versions[0] : ResEdit.Resource.VersionInfo.createEmpty();
  const [a, b, c] = appInfo.version.split('.').map((n) => parseInt(n, 10) || 0);
  vi.setFileVersion(a, b, c, 0, 1033);
  vi.setProductVersion(a, b, c, 0, 1033);
  const strings = {
    FileDescription: appInfo.productName,
    ProductName: appInfo.productName,
    CompanyName: 'Videokonverter-Projekt',
    LegalCopyright: `© ${new Date().getFullYear()} Videokonverter-Projekt`,
    OriginalFilename: `${appInfo.productFilename}.exe`,
    InternalName: appInfo.productName.replace(/\W/g, ''),
    FileVersion: appInfo.version,
    ProductVersion: appInfo.version
  };
  for (const l of vi.getAllLanguagesForStringValues()) vi.setStringValues(l, strings);
  if (!vi.getAllLanguagesForStringValues().length) vi.setStringValues({ lang: 1033, codepage: 1200 }, strings);
  vi.outputToResourceEntries(res.entries);
  res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
  console.log(`  • afterPack: icon + version info written to ${path.basename(exe)}`);
}
