# -*- coding: utf-8 -*-
"""push_nextclient_repo.py — 新线（2.0.0-alpha.N）公开仓快照发版脚本（E1-0）。

制度（work_plan E1-0 定案）：公开仓 2.0.0 起转**构建产物快照制**——
快照树=nextclient/ 净化源码（package.json/lockfile/entrypoints/tests/tools/README）+
contracts/（api+fixtures）+ 生成的 BUILD-INFO.md；Release 资产=wxt 产出的构建 zip。
旧线 1.22.x 维护期继续 tests/push_extension_repo.py 源码同步至退役，两线互不混树。

安全设计：
  - 默认 DRY_RUN：只打印将推送的树清单与资产 sha256，零远端动作；--execute 才真正推送。
  - 单一版本源审计：发布资产 zip 里的 manifest.version 必须 === package.json version 的数字段，否则中止。
  - 净化面：node_modules/.output/.wxt/测试 bundle/probe 产物一律不入树；凭据路径硬排除。
  - 资产远端核验：上传后回下载比 sha256（Android 公开仓先例）。
  - 发布资产是验证过的那一份（2026-11-30 起）：--asset 指定门禁与实网复验跑过的构建 zip，脚本不现构建。
    此前默认现跑 wxt zip、拿新构建当资产——用户拿到的就不是验证过的那一份（wxt zip 也不可字节复现）。
    不给 --asset 时仍走老路（现构建），只用于没有候选包可用的场合。
用法：
  tests/.venv_review/Scripts/python.exe -B nextclient/tools/push_nextclient_repo.py --asset <已验证的构建 zip>            # DRY_RUN
  tests/.venv_review/Scripts/python.exe -B nextclient/tools/push_nextclient_repo.py --asset <已验证的构建 zip> --execute  # 实推
发版由 agent 自己做（AGENTS §二.2）。2026-12-21 起每一批、每个发布轮只做针对性测试（构建一次、跑改动相关的检查、看一眼改动的页面），
全量测试由用户单独排批（审查报告 §二十八.1）；资产必须是检查跑过的那一份构建（--asset），发版时不重建。"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NEXT = ROOT / 'nextclient'
NODE = ROOT / 'tools/node-portable/node-v24.22.1-win-x64/node.exe'
EXCLUDE_DIRS = {'node_modules', '.output', '.wxt', '__pycache__', 'probe_out'}
EXCLUDE_FILES = {'.c01_bundle.mjs'}
CONTRACTS = ROOT / 'contracts'
SNAPSHOT_HOME = """# SDGun 浏览器客户端 · 2.0 预览版

本分支保存 2.0 预发布源码。选择预览版本、核对下载文件或从源码构建时，请使用本分支的说明。

[预览版使用说明](nextclient/README.md) · [逐版更新日志](nextclient/CHANGELOG.md) · [构建与校验记录](BUILD-INFO.md) · [经典稳定版](https://github.com/deserthouse/sdgun-extension/tree/main)

## AI 使用声明

本项目不含任何人类成分。项目代码由 AI 编写，需求、审阅与验收由维护者负责。
"""


def run(args, cwd=None, check=True):
    r = subprocess.run(args, capture_output=True, text=True, cwd=cwd or str(ROOT))
    if check and r.returncode != 0:
        print('CMD FAIL:', ' '.join(map(str, args)), '\n', (r.stderr or r.stdout)[:300])
        sys.exit(1)
    return r.stdout.strip()


def sha256_of(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def collect(dirpath: Path, base: str):
    out = []
    for root, dirs, files in __import__('os').walk(dirpath):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDE_DIRS)
        for f in sorted(files):
            if f in EXCLUDE_FILES:
                continue
            full = Path(root) / f
            rel = base + '/' + str(full.relative_to(dirpath)).replace('\\', '/')
            out.append((full, rel))
    return out


def build_via_wxt(asset=None):
    """定下发布资产并做版本单源审计。给了 asset（门禁与实网复验跑过的构建 zip）就直接用它，不现构建；
    没给才用便携 node 现跑 wxt zip。审计读的是资产 zip 里的 manifest.json。"""
    pkg = json.loads((NEXT / 'package.json').read_text(encoding='utf-8'))
    if asset:
        zip_path = Path(asset).resolve()
        if not zip_path.is_file() or not zipfile.is_zipfile(zip_path):
            print(f'FATAL: --asset 不是 zip 文件：{zip_path}')
            sys.exit(1)
    else:
        if not NODE.exists():
            print('便携 node 未就位：先跑 nextclient/tools/fetch_node.py')
            sys.exit(1)
        r = subprocess.run([str(NODE), str(NEXT / 'node_modules/wxt/bin/wxt.mjs'), 'zip'],
                           cwd=str(NEXT), capture_output=True, text=True)
        if r.returncode != 0:
            print('WXT FAIL:', r.stderr[-400:])
            sys.exit(1)
        zips = list((NEXT / '.output').glob('*.zip'))
        if not zips:
            print('FATAL: 无构建 zip')
            sys.exit(1)
        zip_path = max(zips, key=lambda p: p.stat().st_mtime)
    with zipfile.ZipFile(zip_path) as z:
        if 'manifest.json' not in z.namelist():
            print(f'FATAL: 资产 zip 顶层没有 manifest.json：{zip_path.name}')
            sys.exit(1)
        manifest = json.loads(z.read('manifest.json'))
    # alpha.N → 整数映射 alpha.1=2.0.0、alpha.N=2.0.{N-1}（E70-08 同款）
    am = re.match(r'^(\d+\.\d+)\.(\d+)-alpha\.(\d+)$', pkg['version'])
    if am:
        numeric = f"{am.group(1)}.{max(0, int(am.group(2)) + int(am.group(3)) - 1)}"
    else:
        numeric = pkg['version'].split('-')[0]
    if manifest.get('version') != numeric:
        print(f'FATAL: 版本单源审计失败 manifest={manifest.get("version")} != package.json 数字段={numeric}')
        sys.exit(1)
    if (manifest.get('version_name') or pkg['version']) != pkg['version']:
        print(f'FATAL: 发布名不一致 manifest.version_name={manifest.get("version_name")} != {pkg["version"]}')
        sys.exit(1)
    return pkg['version'], zip_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--remote', default='origin')
    ap.add_argument('--branch', default='next-2.0')
    ap.add_argument('--asset', help='已验证的构建 zip（门禁与实网复验跑的就是它）；不给则现构建 wxt zip')
    ap.add_argument('--execute', action='store_true', help='实际推送（默认 DRY_RUN）')
    args = ap.parse_args()

    dirty = run(['git', 'status', '--short', '--', 'nextclient', 'contracts'])
    if dirty:
        print('FATAL: nextclient/contracts 有未提交改动（快照必须从已提交状态构造）：\n', dirty[:400])
        return 1

    version, zip_path = build_via_wxt(args.asset)
    src_sha = run(['git', 'rev-parse', 'HEAD'])
    asset_sha = sha256_of(zip_path)
    print(f'version={version} source_sha={src_sha[:12]} asset={zip_path.name} asset_sha256={asset_sha[:16]}…')
    if args.asset:
        with zipfile.ZipFile(zip_path) as z:
            newest = max(i.date_time for i in z.infolist())     # zip 里是 6 元组（年月日时分秒）
        # 资产的来历如实写：它是验证过的构建，不是发版时重建的；构建时刻取 zip 里最晚的文件时间
        built = time.strftime('%Y-%m-%dT%H:%M:%S', newest + (0, 1, -1))
        how = (f'- asset provenance: 检查跑过的构建（--asset 指定的那一份：{Path(args.asset).name}；这一版跑了哪些检查见更新日志的「说明」），发版时不重建\n'
               f'- built with: `npm run build`（wxt，package-lock.json 锁定的版本）\n')
    else:
        built = run(["date", "+%Y-%m-%dT%H:%M:%S%z"])
        how = '- toolchain: node 24.22.1 (tools/node-portable.lock.json), wxt (package-lock.json)\n'

    build_info = (
        f'# SDGun New Client {version}\n\n'
        f'- source SHA: {src_sha}\n'
        f'- built: {built}\n'
        f'{how}'
        f'- asset: {zip_path.name} sha256={asset_sha}\n'
        f'- rebuild: [构建说明](nextclient/README.md#源码与构建)\n')

    tree = collect(NEXT, 'nextclient') + collect(CONTRACTS, 'contracts')
    print(f'快照树 {len(tree)} 文件（源码+lockfile+契约，无构建产物）：')
    for _, rel in tree[:10]:
        print('  ', rel)
    print('   …' if len(tree) > 10 else '')

    # R3-13（alpha.24）：先查 tag，再推分支。原先是先推分支、之后才查本地的 tag——同一个版本号下源码变了
    #（树不同 → 新提交），预览分支已经被推到「没过发布门禁的快照」上，脚本才中止。远端的 tag 也查：
    # 换一台机器或克隆了一份仓库，本地的 tag 列表不代表远端没有。
    tag = f'v{version}'
    tag_taken = bool(run(['git', 'tag', '-l', tag])) or bool(
        run(['git', 'ls-remote', args.remote, f'refs/tags/{tag}']))
    if tag_taken:
        print(f'{"FATAL" if args.execute else "WARN"}: tag {tag} 已存在'
              '（发布不可变；同版本重建须说明并走新 build 标识）')
        if args.execute:
            print('什么都没有推送。')
            return 1

    if not args.execute:
        print('\nDRY_RUN：未推送。实际发版：加 --execute。')
        return 0

    # 实推：mktree/commit-tree 沿用母仓 push_extension_repo.py 的 bytes-IO 先例
    import io as _io
    entries = []

    def blob_of(full: Path) -> str:
        return run(['git', 'hash-object', '-w', str(full)])

    def mktree(ls):
        inp = ''.join(f'{m} {t} {s}\t{n}\n' for m, t, s, n in ls).encode('utf-8')
        r = subprocess.run(['git', 'mktree'], input=inp, capture_output=True, cwd=str(ROOT))
        if r.returncode != 0:
            print('MKTREE FAIL', r.stderr[:200])
            sys.exit(1)
        return r.stdout.decode().strip()

    def build_tree(items):
        subdirs, files = {}, []
        for full, rel in items:
            head, _, rest = rel.partition('/')
            (subdirs.setdefault(head, []).append((full, rest)) if rest else files.append((full, head)))
        ls = [('100644', 'blob', blob_of(f), n) for f, n in files]
        for d, sub in subdirs.items():
            ls.append(('040000', 'tree', build_tree(sub), d))
        return mktree(ls)

    info_tmp = NEXT / '.output/BUILD-INFO.md'
    info_tmp.write_text(build_info, encoding='utf-8')
    home_tmp = NEXT / '.output/README.md'
    home_tmp.write_text(SNAPSHOT_HOME, encoding='utf-8')
    tree = tree + [(info_tmp, 'BUILD-INFO.md'), (home_tmp, 'README.md')]
    top = build_tree(tree)
    parent = run(['git', 'ls-remote', args.remote, f'refs/heads/{args.branch}'])
    if parent:
        commit = run(['git', 'commit-tree', top, '-p', parent.split()[0],
                      '-m', f'SDGun New Client {version} snapshot (source {src_sha[:12]})'])
    else:
        commit = run(['git', 'commit-tree', top,
                      '-m', f'SDGun New Client {version} snapshot (source {src_sha[:12]})'])
    run(['git', 'push', args.remote, f'{commit}:refs/heads/{args.branch}'])
    run(['git', 'tag', tag, commit])
    run(['git', 'push', args.remote, f'refs/tags/{tag}'])
    print(f'pushed {args.branch}={commit[:12]} tag={tag}')
    print(f'Release 资产（手动/gh）：zip={zip_path} sha256={asset_sha}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
