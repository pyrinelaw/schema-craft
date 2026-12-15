import { z } from 'zod';
import { BannerComponentSchema, BannerPropsSchema } from './components/banner';
import { CategoryNavComponentSchema, CategoryNavPropsSchema } from './components/category-nav';
import {
  CountdownTimerComponentSchema,
  CountdownTimerPropsSchema,
} from './components/countdown-timer';
import { CouponListComponentSchema, CouponListPropsSchema } from './components/coupon-list';
import {
  FeatureHighlightsComponentSchema,
  FeatureHighlightsPropsSchema,
} from './components/feature-highlights';
import { FlashSaleComponentSchema, FlashSalePropsSchema } from './components/flash-sale';
import { ProductGridComponentSchema, ProductGridPropsSchema } from './components/product-grid';
import { RichTextComponentSchema, RichTextPropsSchema } from './components/rich-text';
import {
  DEFAULT_BANNER_IMAGE_URL,
  DEFAULT_ENDS_AT,
  DEFAULT_PRODUCT_IMAGE_URL,
} from './components/shared';
import type { Component, ComponentType } from './page';

/**
 * ─────────────────────────────────────────────────────────────
 * 組件註冊表（Code-as-Schema Single Source of Truth）
 * ─────────────────────────────────────────────────────────────
 * 集中管理所有已註冊組件的元數據、Zod Schema 與出廠 `defaultProps`，
 * 供 AI Prompt 建構、Component Registry UI 與 MCP 端點共同讀取。
 */

export const ComponentCategorySchema = z.enum([
  'hero',
  'commerce',
  'promotion',
  'editorial',
  'utility',
  'navigation',
  'trust',
]);
export type ComponentCategory = z.infer<typeof ComponentCategorySchema>;

export const COMPONENT_CATEGORY_LABELS = {
  hero: 'Hero & Promos',
  commerce: 'Commerce',
  promotion: 'Promotions',
  editorial: 'Editorial',
  utility: 'Utility',
  navigation: 'Navigation',
  trust: 'Trust & Info',
} as const satisfies Record<ComponentCategory, string>;

type ComponentOfType<T extends ComponentType> = Extract<Component, { type: T }>;

type ComponentRegistryEntry<T extends ComponentType> = {
  readonly type: T;
  readonly displayName: string;
  readonly description: string;
  readonly category: ComponentCategory;
  readonly componentSchema: z.ZodType<ComponentOfType<T>>;
  readonly propsSchema: z.ZodType<ComponentOfType<T>['props']>;
  readonly defaultProps: ComponentOfType<T>['props'];
};

export const COMPONENT_REGISTRY = {
  Banner: {
    type: 'Banner',
    displayName: 'Banner',
    description:
      'Full-width hero promotional banner with headline, subtitle, background image, CTA button, and optional countdown badge.',
    category: 'hero',
    componentSchema: BannerComponentSchema,
    propsSchema: BannerPropsSchema,
    defaultProps: {
      title: 'SUMMER FLASH SALE',
      subtitle: '全場精選單品限時 5 折起，疊加滿減更優惠',
      imageUrl: DEFAULT_BANNER_IMAGE_URL,
      ctaText: '立即選購',
      ctaHref: '#products',
      textAlign: 'center',
      endsAt: null,
    },
  },
  ProductGrid: {
    type: 'ProductGrid',
    displayName: 'ProductGrid',
    description:
      'Responsive e-commerce product showcase grid supporting 2 to 4 columns, pricing, ratings, and add-to-cart actions.',
    category: 'commerce',
    componentSchema: ProductGridComponentSchema,
    propsSchema: ProductGridPropsSchema,
    defaultProps: {
      title: '精選熱賣單品',
      columns: 2,
      ctaText: '加入購物車',
      items: [
        {
          id: 'prod_1',
          name: '草編度假托特包',
          price: 89,
          compareAtPrice: 129,
          imageUrl: DEFAULT_PRODUCT_IMAGE_URL,
          rating: 4.8,
          reviewCount: 37,
        },
        {
          id: 'prod_2',
          name: '復古偏光太陽眼鏡',
          price: 129,
          compareAtPrice: null,
          imageUrl: 'https://images.unsplash.com/photo-1511499767150-a48a237f0083?w=600&q=80',
          rating: 4.9,
          reviewCount: 28,
        },
      ],
    },
  },
  CouponList: {
    type: 'CouponList',
    displayName: 'CouponList',
    description:
      'Claimable promotional voucher strip showing discount labels, minimum spend conditions, and uppercase coupon codes.',
    category: 'promotion',
    componentSchema: CouponListComponentSchema,
    propsSchema: CouponListPropsSchema,
    defaultProps: {
      title: '領取限時優惠券',
      ctaText: '立即領取',
      coupons: [
        {
          id: 'cp_1',
          code: 'SUMMER20',
          discountText: '立減 $20',
          conditionText: '滿 $100 可用',
        },
        {
          id: 'cp_2',
          code: 'VIP50',
          discountText: '立減 $50',
          conditionText: '滿 $200 可用',
        },
      ],
    },
  },
  FlashSale: {
    type: 'FlashSale',
    displayName: 'FlashSale',
    description:
      'Live urgency deal strip combining a promotional badge, live countdown, inventory claim progress bar, and discounted products.',
    category: 'promotion',
    componentSchema: FlashSaleComponentSchema,
    propsSchema: FlashSalePropsSchema,
    defaultProps: {
      title: '限時閃購專區',
      badgeText: 'FLASH SALE',
      endsAt: DEFAULT_ENDS_AT,
      claimedPercent: 62,
      ctaText: '立即搶購',
      ctaHref: '#flash-sale',
      products: [
        {
          id: 'fs_1',
          name: '亞麻透氣襯衫',
          price: 49,
          compareAtPrice: 89,
          imageUrl: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=600&q=80',
        },
        {
          id: 'fs_2',
          name: '極簡皮革斜背包',
          price: 79,
          compareAtPrice: 139,
          imageUrl: 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=600&q=80',
        },
      ],
    },
  },
  RichText: {
    type: 'RichText',
    displayName: 'RichText',
    description:
      'Editorial storytelling or campaign announcement block with eyebrow label, headline, body prose, and optional dual action links.',
    category: 'editorial',
    componentSchema: RichTextComponentSchema,
    propsSchema: RichTextPropsSchema,
    defaultProps: {
      eyebrow: 'NEW ARRIVALS',
      title: '夏日輕旅選物系列',
      body: '精選天然亞麻與透氣材質，打造從城市日常到海島度假皆從容的季節穿搭體驗。',
      textAlign: 'center',
      primaryCtaText: '探索全系列',
      primaryCtaHref: '#collection',
      secondaryCtaText: '查看穿搭靈感',
      secondaryCtaHref: '#lookbook',
    },
  },
  CountdownTimer: {
    type: 'CountdownTimer',
    displayName: 'CountdownTimer',
    description:
      'Standalone campaign urgency countdown block displaying days, hours, minutes, and optional seconds until target end time.',
    category: 'utility',
    componentSchema: CountdownTimerComponentSchema,
    propsSchema: CountdownTimerPropsSchema,
    defaultProps: {
      title: 'SALE ENDS SOON',
      subtitle: '活動倒數結束後將恢復原價',
      endsAt: DEFAULT_ENDS_AT,
      expiredText: '本檔優惠已結束',
      showSeconds: true,
    },
  },
  CategoryNav: {
    type: 'CategoryNav',
    displayName: 'CategoryNav',
    description:
      'Horizontal category quick-navigation bar adapting between icon chips on mobile and pill tabs on desktop.',
    category: 'navigation',
    componentSchema: CategoryNavComponentSchema,
    propsSchema: CategoryNavPropsSchema,
    defaultProps: {
      title: '熱門分類',
      categories: [
        { id: 'cat_1', label: '本週新品', href: '#new-in', icon: 'sparkles', imageUrl: null },
        { id: 'cat_2', label: '包袋配飾', href: '#bags', icon: 'shopping-bag', imageUrl: null },
        { id: 'cat_3', label: '太陽眼鏡', href: '#sunglasses', icon: 'glasses', imageUrl: null },
        { id: 'cat_4', label: '服飾精選', href: '#apparel', icon: 'shirt', imageUrl: null },
        { id: 'cat_5', label: '限時折扣', href: '#sale', icon: 'percent', imageUrl: null },
      ],
    },
  },
  FeatureHighlights: {
    type: 'FeatureHighlights',
    displayName: 'FeatureHighlights',
    description:
      'Store trust and fulfillment guarantee strip highlighting shipping, returns, customer support, and payment security.',
    category: 'trust',
    componentSchema: FeatureHighlightsComponentSchema,
    propsSchema: FeatureHighlightsPropsSchema,
    defaultProps: {
      items: [
        { id: 'fh_1', icon: 'truck', title: '全館滿額免運', description: '下單後 24 小時內出貨' },
        { id: 'fh_2', icon: 'rotate-ccw', title: '30 天安心退換', description: '鑑賞期內無憂退貨' },
        { id: 'fh_3', icon: 'headphones', title: '24/7 線上客服', description: '即時解答商品問題' },
        {
          id: 'fh_4',
          icon: 'shield-check',
          title: '100% 安全結帳',
          description: '全程加密保護交易資訊',
        },
      ],
    },
  },
} as const satisfies { [K in ComponentType]: ComponentRegistryEntry<K> };

export const REGISTERED_COMPONENT_TYPES = [
  'Banner',
  'ProductGrid',
  'CouponList',
  'FlashSale',
  'RichText',
  'CountdownTimer',
  'CategoryNav',
  'FeatureHighlights',
] as const satisfies readonly ComponentType[];

export function getComponentRegistryEntry<T extends ComponentType>(
  type: T,
): (typeof COMPONENT_REGISTRY)[T] {
  return COMPONENT_REGISTRY[type];
}
