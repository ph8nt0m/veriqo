import type { JSX } from 'react'
import { useState } from 'react'
import type { PrimaryView, SnapshotEntry, StackLayer, StackResponse } from '../types'
import { PRIMARY_VIEWS } from '../types'

/**
 * Change Stack — primary view 4개 (ADR-0020).
 *
 * `Overview` / `Layer` / `Blast Radius` / `Architecture Impact`.
 * **전환해도 스냅샷은 바뀌지 않는다** — 같은 데이터를 다르게 읽는 것이다.
 *
 * 화면의 핵심은 **range** 다. 요약이 파일이 아니라 라인 스팬에 붙어 있어야
 * "이 500줄짜리 파일이 무엇을 하나"가 아니라 "이 12줄이 무엇을 하나"를 읽는다.
 */

export const VIEW_LABEL: Record<PrimaryView, string> = {
  overview: 'Overview',
  layer: 'Layer',
  'blast-radius': 'Blast Radius',
  architecture: 'Architecture Impact',
}

export function Stack({
  data,
  snapshots,
  onSnapshot,
  view: viewProp,
  layerNo: layerProp,
  onView,
  onLayer,
}: {
  data: StackResponse
  /** 최근 스냅샷. **최대 25개** — 그 이상은 앵커가 이미 옮겨졌다 */
  snapshots?: readonly SnapshotEntry[]
  onSnapshot?: (snapshotId: string) => void
  /**
   * 바깥에서 뷰·레이어를 몰 수 있다 (`J`/`K`/`d` 단축키).
   *
   * 주지 않으면 **자기 상태로 돈다** — 스택만 떼어 놓고 보는 테스트가
   * 전체 앱 상태를 흉내 내지 않아도 된다. 주면 둘 다 갱신하므로 제어를
   * 뺐다 붙였다 해도 값이 갈라지지 않는다.
   */
  view?: PrimaryView
  layerNo?: number
  onView?: (view: PrimaryView) => void
  onLayer?: (layerNo: number) => void
}): JSX.Element {
  const [ownView, setOwnView] = useState<PrimaryView>('overview')
  const [ownLayerNo, setOwnLayerNo] = useState(1)
  const view = viewProp ?? ownView
  const layerNo = layerProp ?? ownLayerNo
  const setView = (v: PrimaryView): void => {
    setOwnView(v)
    onView?.(v)
  }
  const setLayerNo = (n: number): void => {
    setOwnLayerNo(n)
    onLayer?.(n)
  }
  const layer = data.stack.layers.find((l) => l.number === layerNo) ?? data.stack.layers[0]

  return (
    <section className="stack" aria-label="change stack">
      <header className="section-head">
        <span className="section-name">Change Stack</span>
        <span className="section-hint">
          레이어 &gt; 파일 &gt; range. 요약과 결함이 <strong>파일이 아니라 range 에</strong> 붙는다.
        </span>
      </header>

      {/* **불완전을 숨기지 않는다.** 합성 스택의 조용한 화면은 좋은 소식이 아니다. */}
      {data.origin !== 'generated' && (
        <div className={`banner ${data.origin === 'synthetic' ? 'bad' : 'warn'}`} role="alert">
          <div className="banner-title">
            <span
              className={`dot ${data.origin === 'synthetic' ? 'bad' : 'warn'}`}
              aria-hidden="true"
            />
            {data.originLabel}
          </div>
          {data.notes.length > 0 && (
            <div className="banner-body">
              <ul className="stack-notes">
                {data.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {snapshots !== undefined && snapshots.length > 1 && (
        <div className="snapshots">
          <span className="layer-meta">스냅샷</span>
          {snapshots.map((s) => (
            <button
              key={s.snapshotId}
              type="button"
              className="chip"
              aria-pressed={s.snapshotId === data.stack.snapshotId}
              onClick={() => onSnapshot?.(s.snapshotId)}
              title={`레이어 ${s.layers}개 · ${s.origin}`}
            >
              {s.snapshotId.slice(0, 7)}
              {/* 합성 스냅샷은 표시해 둔다 — 고르면 불완전한 것을 보게 된다 */}
              {s.origin === 'synthetic' ? ' ⚠️' : ''}
            </button>
          ))}
        </div>
      )}

      <div className="views" role="tablist" aria-label="primary view">
        {PRIMARY_VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            className="chip"
            // **`aria-pressed` 를 같이 쓰지 않는다.** tab 롤이 지원하지 않는
            // 속성이라 스크린리더가 "선택됨"과 "눌림"을 둘 다 읽는다.
            // 선택 표시 CSS 는 `.chip[aria-selected='true']` 가 맡는다.
            aria-selected={view === v}
            onClick={() => setView(v)}
          >
            {VIEW_LABEL[v]}
          </button>
        ))}
      </div>

      {view === 'overview' && (
        <div className="stack-body">
          <div className="stack-meta">
            파일 {data.overview.totalFiles}개 · 레이어 {data.stack.layers.length}개 · finding{' '}
            {data.overview.totalFindings}개
            {/* 못 붙인 finding 을 조용히 빼지 않는다 — 화면의 합이 안 맞으면 신뢰를 잃는다 */}
            {data.overview.unanchored > 0 && (
              <span className="warn-text">
                {' '}
                · 레이어에 못 붙인 finding {data.overview.unanchored}개
              </span>
            )}
          </div>
          {data.overview.layers.map((l) => (
            <button
              type="button"
              className="layer-row"
              key={l.number}
              onClick={() => {
                setLayerNo(l.number)
                setView('layer')
              }}
            >
              <span className="layer-no">L{l.number}</span>
              <span className="layer-title">{l.title}</span>
              <span className="spacer" />
              <span className="layer-meta">
                {l.files}파일 · range {l.ranges}
                {l.findings > 0 ? ` · finding ${l.findings}` : ''}
                {l.dependsOn.length > 0 ? ` · ← L${l.dependsOn.join(',L')}` : ''}
              </span>
              {l.topSeverity !== undefined && (
                <span className={`sev ${l.topSeverity}`}>{l.topSeverity}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {view === 'layer' && layer !== undefined && (
        <LayerView
          layer={layer}
          layers={data.stack.layers}
          anchored={data.anchored}
          onPick={setLayerNo}
        />
      )}

      {view === 'blast-radius' && (
        <div className="stack-body">
          <div className="stack-meta">
            변경이 퍼진 범위다. <strong>의존성 그래프가 아니다</strong> — 실제로 바뀐 것만 센다.
          </div>
          {data.blastRadius.crossLayer.length > 0 && (
            <div className="more">
              여러 레이어에 걸친 파일 {data.blastRadius.crossLayer.length}개 — 관심사가 섞였다는
              신호다.
            </div>
          )}
          {data.blastRadius.nodes.map((n) => (
            <div className="blast-row" key={n.path}>
              <code className="blast-path">{n.path}</code>
              <span className="spacer" />
              <span className="layer-meta">
                L{n.layers.join(',L')} · range {n.ranges}
                {n.findings > 0 ? ` · finding ${n.findings}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {view === 'architecture' && (
        <div className="stack-body">
          {data.architecture.cycles.length > 0 && (
            // 찾아서 지우지 않고 보여준다 — 조용히 간선을 끊으면 그래프가 왜
            // 이상한지 알 수 없다.
            <div className="more warn-text">
              순환 의존 {data.architecture.cycles.length}개:{' '}
              {data.architecture.cycles.map((c) => `L${c.join('→L')}`).join(', ')}
            </div>
          )}
          {data.architecture.edges.length === 0 ? (
            <div className="more">레이어 간 의존이 기록되지 않았다.</div>
          ) : (
            <div className="stack-meta">
              {data.architecture.edges.map((e) => (
                <div key={`${e.from}-${e.to}`}>
                  L{e.from} → L{e.to}
                </div>
              ))}
            </div>
          )}
          {data.architecture.withDiagram === 0 ? (
            // **빈 탭으로 둔다.** 시시한 다이어그램을 만들지 않는다.
            <div className="more">그릴 만한 구조가 없어 다이어그램이 없다.</div>
          ) : (
            data.architecture.layers
              .filter((l) => l.diagram !== undefined)
              .map((l) => (
                <div className="diagram" key={l.number}>
                  <div className="layer-meta">
                    L{l.number} {l.title} · {l.diagram?.kind}
                  </div>
                  <pre className="mermaid-src">{l.diagram?.mermaid}</pre>
                </div>
              ))
          )}
        </div>
      )}
    </section>
  )
}

function LayerView({
  layer,
  layers,
  anchored,
  onPick,
}: {
  layer: StackLayer
  layers: StackLayer[]
  anchored: StackResponse['anchored']
  onPick: (n: number) => void
}): JSX.Element {
  return (
    <div className="stack-body">
      <div className="layer-picker">
        {layers.map((l) => (
          <button
            key={l.number}
            type="button"
            className="chip"
            aria-pressed={l.number === layer.number}
            onClick={() => onPick(l.number)}
          >
            L{l.number}
          </button>
        ))}
      </div>
      <div className="layer-title-big">
        L{layer.number} {layer.title}
      </div>
      <div className="stack-meta">{layer.rationale}</div>
      {layer.files.map((f) => (
        <div className="stack-file" key={f.path}>
          <code className="blast-path">{f.path}</code>
          {f.ranges.map((r) => {
            const hits = anchored.filter(
              (a) => a.path === f.path && a.range?.start === r.start && a.range?.end === r.end,
            ).length
            return (
              <div className="range-row" key={`${r.start}-${r.end}`}>
                <span className="range-lines">
                  {r.start}–{r.end}
                </span>
                <span className={`range-cx ${r.complexity}`}>{r.complexity}</span>
                <span className="range-summary">{r.summary}</span>
                {hits > 0 && <span className="range-findings">finding {hits}</span>}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
