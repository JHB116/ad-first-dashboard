# -*- coding: utf-8 -*-
"""build_data.py — 가짜 원천으로 분류 · 집계 · 이어 붙이기를 검증 (모든 숫자는 임의값)"""
import gzip
import os
import json

import numpy as np
import pandas as pd
import pytest

import build_data as bd
import make_sample as ms


@pytest.fixture(scope='module')
def sample(tmp_path_factory):
    out = tmp_path_factory.mktemp('sample')
    ms.main(out)
    return out


@pytest.fixture(scope='module')
def payload(sample):
    return bd.build([sample / 'sample_row.pkl'])


def frame(sec):
    return bd.decode(sec)[0]


def test_classify_rules():
    df = pd.DataFrame({
        'adtype': ['SA', 'SA', 'SA', 'SA', 'DA', 'DA', 'DA', 'DA', 'DA', 'Message', 'PA', 'APP', 'viral', '-'],
        'ch': ['브랜드검색', '사이트검색광고', '사이트검색', '쇼핑검색광고', '포탈', '네트워크배너', '생활밀착형앱', '링크사', 'SNS', 'DB발송', '상품피드', '-', '-', '-'],
        'md': ['네이버', '네이버', '구글', '네이버', '카카오', 'PAYCO', '토스', '링크프라이스', 'FB/IG', '카카오', '크리테오', '-', '-', '-'],
    })
    got = [None if pd.isna(v) else v for v in bd.classify(df)]
    assert got == ['브랜드검색광고', '사이트검색광고', '사이트검색광고', '쇼핑검색광고', 'DA', 'DA(페이먼츠)', 'DA(페이먼츠)',
                   'DA(페이먼츠)', 'DA', '메시지', 'PA', None, None, None]


def test_to_num_cleans_strings():
    s = pd.Series([' - ', '########', '1,234', 5, None, '-3.5'])
    assert bd.to_num(s).tolist() == [0, 0, 1234, 5, 0, -3.5]


def test_row_totals_match_raw(sample, payload):
    raw = bd.prep_row(bd.load_row_raw(sample / 'sample_row.pkl'))
    raw['t'] = bd.classify(raw)
    raw = raw[raw['t'].notna()]
    got = frame(payload['row'])
    for m in ['cost', 'join', 'fp', 'fpr', 'nb', 'nrev', 'fpn', 'buy', 'rev', 'wb', 'uv', 'uvn', 'nrv']:
        assert np.allclose(raw.groupby('t')[m].sum().sort_index(), got.groupby('t')[m].sum().sort_index(), atol=0.5), m
    # 차원별 합도 보존 (브랜드/기획전 · 디바이스)
    for k in ['bp', 'dev', 'camp', 'dept']:
        assert np.allclose(raw.groupby(k)['cost'].sum().sort_index(), got.groupby(k)['cost'].sum().sort_index(), atol=0.5), k
    assert (got['cost'] < 0).any()                       # 음수 조정분 합산
    assert payload['row']['dims']['t'] == bd.TYPES       # 유형 순서 고정
    assert set(payload['row']['dims']['dev']) == {'PC', 'Mobile', 'APP'}
    assert {'검색팀', '제휴팀'} <= set(payload['row']['dims']['dept'])   # 구분_부서명


def test_row_source_info(payload):
    src = payload['source']['row']
    assert (src['from'], src['to'], src['days']) == ('2025-01-01', '2026-09-29', 637)
    assert src['unclassified']['rows'] > 0 and src['unclassified']['adtypes'] == ['APP']


def test_lite_drops_dims(sample):
    p = bd.build([sample / 'sample_row.pkl'], lite=True)
    assert set(p['row']['dims']) == {'t', 'ch', 'md', 'src', 'camp'}


def test_append_to_base_replaces_overlap(sample, payload):
    # 기존 백업(~9/29) + 추가 파일(9/29~10/4): 9/29 는 새 값으로 교체, 나머지 날짜는 유지
    p2 = bd.build([sample / 'sample_row_1001.pkl'], base=json.loads(bd.to_json(payload)))
    assert p2['source']['row']['to'] == '2026-10-04' and p2['source']['row']['days'] == 642
    old, new = frame(payload['row']), frame(p2['row'])
    add = bd.prep_row(bd.load_row_raw(sample / 'sample_row_1001.pkl'))
    add['t'] = bd.classify(add)
    add = add[add['t'].notna()]
    d = pd.Timestamp('2026-09-29')
    assert new[new['date'] == d]['cost'].sum() == pytest.approx(add[add['date'] == d]['cost'].sum(), abs=1)
    d = pd.Timestamp('2026-09-28')
    assert new[new['date'] == d]['cost'].sum() == pytest.approx(old[old['date'] == d]['cost'].sum(), abs=1)
    assert p2['source']['row']['files'] == ['sample_row.pkl', 'sample_row_1001.pkl']


def test_multiple_row_files_later_wins(sample):
    p = bd.build([sample / 'sample_row.pkl', sample / 'sample_row_1001.pkl'])
    p_rev = bd.build([sample / 'sample_row_1001.pkl', sample / 'sample_row.pkl'])
    a, b = frame(p['row']), frame(p_rev['row'])
    d = pd.Timestamp('2026-09-29')
    assert a[a['date'] == d]['cost'].sum() != pytest.approx(b[b['date'] == d]['cost'].sum())


def test_old_backup_without_new_metrics(sample, payload):
    # 구매고객(buy) 등이 없던 예전 백업에 이어 붙이면, 예전 날짜는 그 지표가 '데이터 없음'
    old = json.loads(bd.to_json(payload))
    for m in ('buy', 'rev', 'wb'):
        del old['row']['f'][m]
    p2 = bd.build([sample / 'sample_row_1001.pkl'], base=old)
    na = p2['row']['na']
    assert set(na) == {'buy', 'rev', 'wb'}
    assert na['buy'][0] == '2025-01-01' and na['buy'][-1] == '2026-09-28'
    f = frame(p2['row'])
    assert f[f['date'] >= '2026-09-29']['buy'].sum() > 0


def test_alias_column_name(payload):
    # 원천의 '지표_비회원UV' 는 ROW_ALIASES 로 '지표_UV(비회원)'(uvn) 이 된다
    f = frame(payload['row'])
    assert f['uvn'].sum() > 0 and 'uvn' not in payload['row'].get('na', {})


def test_canon_header_variants():
    assert bd.canon('지표_순결제고객수(당년신규)') == '지표_당년신규순결제고객수'
    assert bd.canon('지표_순결제거래액 (당년신규)') == '지표_당년신규순결제거래액'
    assert bd.canon(' 지표_UV（회원） ') == '지표_UV(회원)'
    assert bd.canon('지표_UV (비회원)') == '지표_UV(비회원)'
    assert bd.canon('지표_회원UV') == '지표_UV(회원)'
    assert bd.canon('기간_일자') == '기간_일자' and bd.canon('기타컬럼') == '기타컬럼'


def test_member_uv_gives_non_member_uv(sample, payload):
    # 추가분 원천은 비회원UV 없이 회원UV 만 있다 → 비회원UV = UV(전체) − 회원UV, '데이터 없음' 아님
    p2 = bd.build([sample / 'sample_row_1001.pkl'], base=json.loads(bd.to_json(payload)))
    add = bd.load_row_raw(sample / 'sample_row_1001.pkl')
    f = frame(p2['row'])
    new = f[f['date'] >= '2026-09-29']
    raw = add[add['구분_광고유형'] != 'APP']
    assert new['uvn'].sum() == pytest.approx((bd.to_num(raw['지표_UV(전체)']) - bd.to_num(raw['지표_UV(회원)'])).sum(), abs=1)
    assert new['uvn'].sum() > 0 and 'uvn' not in p2['row'].get('na', {})


def test_site_report_replaces_site_search_rows(sample):
    # 사이트검색 리포트가 있는 날짜는 로우의 사이트검색광고 행 대신 리포트 행 — 다른 유형은 그대로
    files = [sample / 'sample_row.pkl', sample / 'sample_row_1001.pkl']
    p0, p1 = bd.build(files), bd.build(files + [sample / 'sample_site.pkl'])
    a, b = frame(p0['row']), frame(p1['row'])
    site = bd.prep_row(bd.load_row_raw(sample / 'sample_site.pkl'), 'site')
    assert bd.source_kind(sample / 'sample_site.pkl') == 'site' and bd.source_kind(sample / 'sample_row.pkl') == 'row'
    on = lambda f: f[(f['date'] >= '2026-09-01') & (f['t'] == bd.SITE_TYPE)]
    for m in ('cost', 'fp', 'fpr', 'nrev', 'uvn'):
        assert on(b)[m].sum() == pytest.approx(site[m].sum(), abs=1), m
    assert on(a)['cost'].sum() != pytest.approx(on(b)['cost'].sum())
    other = lambda f: f[f['t'] != bd.SITE_TYPE].groupby('t')['cost'].sum()
    assert np.allclose(other(a), other(b))
    before = lambda f: f[(f['date'] < '2026-09-01') & (f['t'] == bd.SITE_TYPE)]['cost'].sum()
    assert before(a) == pytest.approx(before(b))
    assert set(b[b['t'] == bd.SITE_TYPE]['rcamp']) >= {'자사', '입점'} and '골프' in set(b['cat']) and '확장소재' in set(b['kind'])
    assert '닥스' in set(b['bp'])                       # 브랜드/기획전 '-' → 브랜드
    assert len(p1['row']['siteDates']) == 34 and p1['row']['siteDates'][0] == '2026-09-01'
    info = p1['source']['row']['site']
    assert info['days'] == 34 and info['cmp']['cost'][1] == pytest.approx(site['cost'].sum(), abs=1)
    assert 'partial' not in p1['row']


def test_site_rows_kept_when_row_file_replaces_dates(sample):
    # 리포트가 들어간 백업에 로우만 새로 넣어도(같은 날짜 교체) 사이트검색광고는 리포트 값을 유지
    p1 = bd.build([sample / 'sample_row.pkl', sample / 'sample_site.pkl'])
    p2 = bd.build([sample / 'sample_row_1001.pkl'], base=json.loads(bd.to_json(p1)))
    a, b = frame(p1['row']), frame(p2['row'])
    d = pd.Timestamp('2026-09-29')
    sa, sb = a[(a['date'] == d) & (a['t'] == bd.SITE_TYPE)], b[(b['date'] == d) & (b['t'] == bd.SITE_TYPE)]
    assert sb['cost'].sum() == pytest.approx(sa['cost'].sum(), abs=1) and set(sb['rcamp']) == set(sa['rcamp'])
    assert b[(b['date'] == d) & (b['t'] == 'DA')]['cost'].sum() != pytest.approx(a[(a['date'] == d) & (a['t'] == 'DA')]['cost'].sum())
    assert '2026-09-29' in p2['row']['siteDates']


def test_site_report_only_is_partial(sample):
    p = bd.build([sample / 'sample_site.pkl'])
    assert p['row']['partial'] == {'types': [bd.SITE_TYPE]} and p['row']['dims']['t'] == [bd.SITE_TYPE]
    assert p['source']['row']['site']['cmp']['cost'][0] is None


def test_2024_file_missing_columns_marked_na(sample):
    p = bd.build([sample / 'sample_row_2024.pkl', sample / 'sample_row.pkl'])
    na = p['row']['na']
    assert set(na) == {'fpn', 'nb', 'nrev', 'wb', 'uvn'}
    for m in na:
        assert na[m][0] == '2024-01-01' and na[m][-1] == '2024-12-31' and len(na[m]) == 366
    assert p['source']['row']['na']['nb'] == {'from': '2024-01-01', 'to': '2024-12-31', 'days': 366}
    assert p['source']['row']['from'] == '2024-01-01'
    # 있는 지표(첫구매 · 구매고객)는 2024년도 들어온다
    f = frame(p['row'])
    y24 = f[f['date'] < '2025-01-01']
    assert y24['fp'].sum() > 0 and y24['buy'].sum() > 0
    # 이어 붙여도 '데이터 없음' 날짜가 유지된다
    p2 = bd.build([sample / 'sample_row_1001.pkl'], base=json.loads(bd.to_json(p)))
    assert p2['row']['na']['nb'] == na['nb']


def test_backup_names_do_not_collide(sample, payload, tmp_path, monkeypatch):
    # 로우 · 사이트검색 리포트만 · 로우 + 리포트 백업은 같은 날짜여도 파일 이름이 다르다
    monkeypatch.setattr(bd, 'OUT_DIR', tmp_path)
    site = bd.build([sample / 'sample_site.pkl'])
    both = bd.build([sample / 'sample_row.pkl', sample / 'sample_site.pkl'])
    names = [bd.write_backup(p, '20261021').name for p in (payload, site, both)]
    assert names == ['광고신규대시보드_백업_20261021.json.gz', '광고신규대시보드_사이트검색_20261021.json.gz',
                     '광고신규대시보드_백업_20261021_사이트검색포함.json.gz']
    assert len(list(tmp_path.glob('*.json.gz'))) == 3


def test_backup_roundtrip(payload, tmp_path, monkeypatch):
    monkeypatch.setattr(bd, 'OUT_DIR', tmp_path)
    p = bd.write_backup(payload)
    assert p.name == '광고신규대시보드_백업_20260929.json.gz'
    back = bd.read_backup(p)
    assert back['format'] == 'ad-new-dashboard-backup' and back['version'] == 1
    assert back['row']['n'] == len(back['row']['f']['d'])
    with gzip.open(p) as f:
        assert json.load(f)['lastDate'] == '2026-09-29'


def test_missing_date_column_is_error(tmp_path):
    p = tmp_path / 'bad.csv'
    pd.DataFrame({'a': [1]}).to_csv(p, index=False)
    with pytest.raises(Exception):
        bd.build([p])


@pytest.mark.parametrize('enc,sep,fmt', [('utf-8-sig', ',', '%Y-%m-%d'), ('cp949', '\t', '%Y.%m.%d'),
                                         ('utf-8-sig', ',', '%Y%m%d'), ('utf-16', '\t', None)])
def test_csv_row_file(tmp_path, enc, sep, fmt):
    # 엑셀에서 저장한 csv: 인코딩 · 구분자 · 날짜 형식 · 천단위 콤마가 달라도 같은 결과
    df = ms.make_row('2024-01-01', '2024-01-10')
    d = df.copy()
    if fmt:
        d['기간_일자'] = pd.to_datetime(d['기간_일자'], unit='D', origin='1899-12-30').dt.strftime(fmt)
    d['지표_광고비'] = d['지표_광고비'].map(lambda v: f'{v:,}' if isinstance(v, (int, float)) else v)
    p = tmp_path / 'row.csv'
    d.to_csv(p, index=False, encoding=enc, sep=sep)
    got = bd.build([p])
    ref = bd.build([_pkl(tmp_path, df)])
    assert got['row']['dates'] == ref['row']['dates'] == [f'2024-01-{i:02d}' for i in range(1, 11)]
    assert sum(got['row']['f']['cost']) == sum(ref['row']['f']['cost'])
    assert sum(got['row']['f']['fp']) == sum(ref['row']['f']['fp'])


def _pkl(tmp_path, df):
    p = tmp_path / 'ref.pkl'
    df.to_pickle(p)
    return p


@pytest.mark.parametrize('enc', ['utf-8-sig', 'utf-8', 'cp949'])
@pytest.mark.parametrize('shift', range(4))
def test_csv_korean_at_byte_boundary(tmp_path, enc, shift):
    # 판별용으로 앞부분을 바이트 수로 자르면 한글 글자 중간이 잘려 '인코딩을 읽지 못했습니다'가 나던 문제
    hdr = '기간_일자,구분_광고유형,구분_채널,구분_매체명,구분_캠페인,지표_광고비\n'
    body = ''.join(f'2024-01-{(i % 28) + 1:02d},SA,브랜드검색,네이버,{"x" * shift}가나다라마바사캠페인{i},1000\n' for i in range(400))
    p = tmp_path / 'row.csv'
    p.write_bytes((hdr + body).encode(enc))
    df = bd.read_csv_any(p)
    assert len(df) == 400 and df.columns[0] == '기간_일자' and df.iloc[0, 4].endswith('가나다라마바사캠페인0')


def test_csv_partly_broken_bytes_still_reads(tmp_path):
    hdr = '기간_일자,구분_광고유형,구분_채널,구분_매체명,구분_캠페인,지표_광고비\n'
    body = ''.join(f'2024-01-{(i % 28) + 1:02d},SA,브랜드검색,네이버,캠페인{i},1000\n' for i in range(300)).encode('utf-8')
    p = tmp_path / 'row.csv'
    p.write_bytes(hdr.encode('utf-8') + body[:3000] + b'\xff\xfe' + body[3000:])
    df = bd.read_csv_any(p)
    assert len(df) == 300 and df.columns[0] == '기간_일자'


def test_unpack_upload_zip_gz(tmp_path):
    import gzip as gz
    import io
    import zipfile
    df = ms.make_row('2024-01-01', '2024-01-05')
    df['기간_일자'] = pd.to_datetime(df['기간_일자'], unit='D', origin='1899-12-30').dt.strftime('%Y-%m-%d')
    csv = df.to_csv(index=False).encode('utf-8-sig')
    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('로우_2024.csv', csv)
        z.writestr('__MACOSX/._x', b'junk')
        z.writestr('설명.txt', b'x')
    zbuf.seek(0)
    (tmp_path / 'z').mkdir()
    ps = bd.unpack_upload('rows.zip', zbuf, tmp_path / 'z')
    assert [p.name for p in ps] == ['로우_2024.csv']
    (tmp_path / 'g').mkdir()
    pg = bd.unpack_upload('로우_2024.csv.gz', io.BytesIO(gz.compress(csv)), tmp_path / 'g')
    assert [p.name for p in pg] == ['로우_2024.csv']
    a, b = bd.build(ps), bd.build(pg)
    assert a['row']['dates'] == b['row']['dates'] == [f'2024-01-0{i}' for i in range(1, 6)]
    assert sum(a['row']['f']['cost']) == sum(b['row']['f']['cost'])


def test_is_backup(payload, tmp_path):
    import gzip as gz
    p = tmp_path / 'b.json.gz'
    p.write_bytes(bd.backup_bytes(payload))
    j = tmp_path / 'b.json'
    j.write_bytes(gz.decompress(p.read_bytes()))
    c = tmp_path / 'r.csv'
    c.write_text('기간_일자,구분_광고유형\n2024-01-01,SA\n', encoding='utf-8')
    assert bd.is_backup(p) and bd.is_backup(j) and not bd.is_backup(c)


def test_cache_refreshes_when_file_replaced_with_old_mtime(tmp_path, monkeypatch):
    # 같은 이름의 원천을 새로 받아 덮어써도(복사로 수정시각이 예전 그대로) 예전 캐시를 쓰지 않는다
    monkeypatch.setattr(bd, 'CACHE_DIR', tmp_path / 'cache')
    p = tmp_path / 'row.csv'
    small = ms.make_row('2026-09-01', '2026-09-02').drop(columns=['지표_순결제거래액'])
    small.to_csv(p, index=False, encoding='utf-8-sig')
    old_mtime = p.stat().st_mtime_ns
    _, miss1 = bd.load_prepped(p)
    assert 'nrv' in miss1
    _, again = bd.load_prepped(p)                       # 그대로면 캐시
    assert again == miss1
    ms.make_row('2026-09-01', '2026-09-03').to_csv(p, index=False, encoding='utf-8-sig')
    os.utime(p, ns=(old_mtime, old_mtime))
    df2, miss2 = bd.load_prepped(p)
    assert 'nrv' not in miss2 and df2['date'].nunique() == 3


def test_file_format_by_content(tmp_path):
    # 확장자가 아니라 내용으로 형식을 정한다 — 이름만 .xlsx 인 csv · xlsb, 진짜 xlsx, 읽을 수 없는 파일(OLE · DRM 등)
    import zipfile
    import pytest
    csv = tmp_path / 'a.xlsx'
    csv.write_text('기간_일자,지표_광고비\n2026-01-01,1\n', encoding='utf-8-sig')
    assert bd.file_format(csv) == 'csv'
    xlsb = tmp_path / 'b.xlsx'
    with zipfile.ZipFile(xlsb, 'w') as z:
        z.writestr('xl/workbook.bin', b'')
    assert bd.file_format(xlsb) == 'xlsb'
    real = tmp_path / 'c.xlsx'
    pd.DataFrame({'기간_일자': ['2026-01-01'], '지표_광고비': [1]}).to_excel(real, sheet_name='로우', index=False)
    assert bd.file_format(real) == 'xlsx'
    ole = tmp_path / 'd.xlsx'
    ole.write_bytes(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1' + b'\x00' * 100)
    with pytest.raises(ValueError, match='DRM'):
        bd.file_format(ole)


def test_row_sheet_by_year(tmp_path):
    """'로우' 시트가 없으면 'YY년_로우' 시트를 전부(오래된 연도부터) 읽고, 연도 시트는 그 연도 날짜만 쓴다"""
    assert bd.row_sheets(['요약', '로우', '26년_로우']) == [('로우', None)]
    assert bd.row_sheets(['요약', '26년_로우', '25년_로우', '히스토리']) == [('25년_로우', 2025), ('26년_로우', 2026)]
    assert bd.row_sheets(['요약', '25년_로우', '27년_로우', '26년_로우']) == [('25년_로우', 2025), ('26년_로우', 2026), ('27년_로우', 2027)]
    assert bd.row_sheets(['요약', '숨김_AF코드성과']) == []
    f = tmp_path / '일보고서.xlsx'
    with pd.ExcelWriter(f) as w:
        pd.DataFrame({'요약': [1]}).to_excel(w, sheet_name='요약', index=False)
        pd.DataFrame({'기간_일자': ['2026-01-01'], '지표_광고비': [7]}).to_excel(w, sheet_name='26년_로우', index=False)
        pd.DataFrame({'기간_일자': ['2025-01-01', '2026-01-01'], '지표_광고비': [9, 5]}).to_excel(w, sheet_name='25년_로우', index=False)
    assert bd.source_kind(f) == 'row'
    df = pd.concat(list(bd.iter_raw(f)))
    assert list(df['기간_일자'].astype(str)) == ['2025-01-01', '2026-01-01']   # 25년 시트의 2026 날짜는 빼고 26년 시트 값
    assert list(df['지표_광고비'].astype(str)) == ['9', '7']
    payload = bd.build([f], use_cache=False)
    assert (payload['source']['row']['from'], payload['source']['row']['to']) == ('2025-01-01', '2026-01-01')
