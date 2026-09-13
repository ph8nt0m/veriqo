import { PACKAGE_NAME as CONFIG } from '@veriqo/config'
import { PACKAGE_NAME as STORE } from '@veriqo/store'
import { describe, expect, it } from 'vitest'
import { PACKAGE_NAME } from './index.js'

describe('workspace 배선', () => {
  it('자기 패키지를 export 한다', () => {
    expect(PACKAGE_NAME).toBe('@veriqo/core')
  })

  it('의존 패키지를 workspace 프로토콜로 해석한다', () => {
    expect(CONFIG).toBe('@veriqo/config')
    expect(STORE).toBe('@veriqo/store')
  })
})
