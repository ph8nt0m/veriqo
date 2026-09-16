import type { JSX } from 'react'
import { useState } from 'react'
import type { ConfigResponse } from '../types'

/**
 * 설정 + 라이브 Preview (ADR-0020).
 *
 * **왼쪽은 값, 오른쪽은 결과.** 설정 화면의 흔한 실패는 사용자가 키를
 * 바꾸고도 무엇이 달라지는지 모르는 것이다 — `profile: chill` 이 무슨 뜻인지
 * 설명하는 대신 "낮은 심각도는 접힌 섹션으로 옮긴다"를 보여준다.
 */
export function Config({ data }: { data: ConfigResponse }): JSX.Element {
  const [showYaml, setShowYaml] = useState(false)

  return (
    <section className="config" aria-label="설정">
      <header className="section-head">
        <span className="section-name">설정</span>
        <span className="section-hint">
          {data.files.length === 0 ? (
            // **파일이 없는 것도 정상이다.** 그 사실을 말하지 않으면 사용자는
            // 자기 설정이 안 읽혔다고 생각한다.
            <>
              설정 파일이 없어 <strong>전부 기본값</strong>이다. 바꾸려면 리포 루트에{' '}
              <code>.coderabbit.yaml</code> 을 만든다.
            </>
          ) : (
            <>읽은 파일: {data.files.map((f) => f).join(', ')}</>
          )}
        </span>
      </header>

      <div className="preview-rows">
        {data.preview.rows.map((r) => (
          <div className={`preview-row${r.warn === true ? ' warn' : ''}`} key={r.label}>
            <span className="preview-label">{r.label}</span>
            <span className="preview-value">{r.value}</span>
            {r.effect !== undefined && <span className="preview-effect">{r.effect}</span>}
          </div>
        ))}
      </div>

      {data.preview.instructions.length > 0 && (
        <div className="preview-block">
          <div className="preview-label">path instructions</div>
          {data.preview.instructions.map((i) => (
            <div className="preview-row" key={i.path}>
              <code className="preview-value">{i.path}</code>
              <span className="preview-effect">{i.files}개 파일에 걸린다</span>
            </div>
          ))}
        </div>
      )}

      {/* **모르는 것을 아는 척하지 않는다.** */}
      {data.preview.unknown.length > 0 && (
        <div className="more">
          {data.preview.unknown.map((u) => (
            <div key={u}>· {u}</div>
          ))}
        </div>
      )}

      <div className="preview-block">
        <button type="button" className="btn" onClick={() => setShowYaml((v) => !v)}>
          {showYaml ? '해석된 YAML 숨기기' : '해석된 YAML 보기'}
        </button>
        {showYaml && <pre className="mermaid-src">{data.yaml}</pre>}
      </div>
    </section>
  )
}
