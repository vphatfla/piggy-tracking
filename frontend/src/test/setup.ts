import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Each spec mounts into a fresh document. Without this a previous test's DOM
// stays behind and `getByRole` starts matching two nodes instead of one.
afterEach(cleanup)
