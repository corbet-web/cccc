export interface MerchantSource {
  id: string;
  device_id: string;
  seller: string;
  url: string;
  sku: string;
  product_id?: string;
  variant_id?: string;
  currency: string;
  /** A storefront market, never a claim about destination shipping. */
  region?: string;
}
export const MERCHANT_SOURCES: readonly MerchantSource[] = [
  {id: 'acasis-ac2584', device_id: 'acasis-catalogue-8166263423205', seller: 'ACASIS direct', sku: 'AC-2584', product_id: '8166263423205', variant_id: '43794572345573', currency: 'USD',
    url: 'https://www.acasis.com/products/acasis-hd-capture-card-sdi-hdmi-compatible-pcie-1920-1080p-60fps-capture-record-image-for-ps5-ns-computer-live-streaming?variant=43794572345573'},
  {id: 'avermedia-gc575-us', device_id: 'avermedia-gc575', seller: 'AVerMedia US direct', sku: 'GC575', product_id: '8847796044068', variant_id: '47369084469540', currency: 'USD', region: 'US',
    url: 'https://shop-us.avermedia.com/products/avermedia-live-gamer-4k-2-1-gc575?variant=47369084469540'},
  {id: 'zowietek-zowiebox-pro', device_id: 'zowietek-zowiebox-pro', seller: 'Zowietek direct', sku: '30721-110', currency: 'USD',
    url: 'https://zowietek.com/store/product/zowiebox-pro-4k60-ai-video-encoder-decoder-ndi6-wifi6/'},
];
