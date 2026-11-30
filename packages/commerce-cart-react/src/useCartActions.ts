import { useCartContext } from './CartProvider.js'

export function useCartActions() {
  return useCartContext('useCartActions').actions
}