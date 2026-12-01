import type { PropsWithChildren, ReactNode } from 'react'
import type { RenderOptions } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { DirectionProvider } from './direction'

vi.mock('@testing-library/react', async importOriginal => {
  const library = await importOriginal<typeof import('@testing-library/react')>()
  return {
    ...library,
    render(ui: ReactNode, options?: RenderOptions) {
      const CustomWrapper = options?.wrapper
      function Wrapper({ children }: PropsWithChildren) {
        return (
          <DirectionProvider dir="rtl">
            {CustomWrapper ? <CustomWrapper>{children}</CustomWrapper> : children}
          </DirectionProvider>
        )
      }
      return library.render(ui, { ...options, wrapper: Wrapper })
    },
  }
})

let previousDirection: string
beforeEach(() => {
  previousDirection = document.documentElement.dir
  document.documentElement.dir = 'rtl'
})

afterEach(() => {
  document.documentElement.dir = previousDirection
})
