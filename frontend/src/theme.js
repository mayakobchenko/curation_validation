import { useEffect, useState } from 'react'
import { theme as antTheme } from 'antd'

// The look of the EBRAINS design system (the same tokens and fonts as the curation platform), on top of Ant Design.
const FONT = '"IBM Plex Sans", Inter, Helvetica, Arial, sans-serif'

export function useSystemDark() {
  const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
  const [dark, setDark] = useState(!!query?.matches)
  useEffect(() => {
    if (!query) return undefined
    const on = (e) => setDark(e.matches)
    query.addEventListener('change', on)
    return () => query.removeEventListener('change', on)
  }, [query])
  return dark
}

export function antdTheme(dark) {
  return {
    algorithm: dark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
    token: {
      colorPrimary: dark ? '#00C87B' : '#00B56F',
      colorLink: dark ? '#00C87B' : '#007734',
      colorSuccess: dark ? '#63fb92' : '#00a94f',
      colorSuccessBg: dark ? '#0f2a1d' : '#effff3', colorSuccessBorder: dark ? '#1f5a3a' : '#bdeccb',
      colorErrorBg: dark ? '#33171b' : '#fff0f1', colorErrorBorder: dark ? '#6a2b34' : '#ffc9cd',
      colorWarningBg: dark ? '#2e2e14' : '#fff9e0', colorWarningBorder: dark ? '#5c5c1f' : '#f1e3a0',
      colorInfoBg: dark ? '#14243a' : '#eef5fd', colorInfoBorder: dark ? '#274a78' : '#c8dcf5',
      colorWarning: '#e0a000',
      colorError: dark ? '#ff7a8c' : '#d01111',
      colorInfo: dark ? '#9ec5ff' : '#15496D',
      colorBgLayout: dark ? '#171717' : '#F9FAFB',
      colorBgContainer: dark ? '#242424' : '#FFFFFF',
      colorBorder: dark ? '#3a3a3a' : '#dcdcdc',
      colorBorderSecondary: dark ? '#2e2e2e' : '#ececec',
      colorText: dark ? '#f2f2f2' : '#07140D',
      colorTextSecondary: dark ? '#d8d8d8' : '#4d4d4d',
      colorTextTertiary: dark ? '#8c8c8c' : '#6e6e6e',
      borderRadius: 8,
      borderRadiusLG: 12,
      fontFamily: FONT,
      fontSize: 14,
      controlHeight: 36,
    },
    components: {
      Button: { primaryColor: '#07140D', fontWeight: 600, primaryShadow: 'none', defaultShadow: 'none' },
      Table: { headerBg: dark ? '#2a2a2a' : '#f5f6f6', headerColor: dark ? '#d8d8d8' : '#4d4d4d', headerSplitColor: 'transparent', borderColor: dark ? '#2e2e2e' : '#ececec' },
      Tabs: { itemSelectedColor: dark ? '#00C87B' : '#007734', inkBarColor: dark ? '#00C87B' : '#00B56F', titleFontSize: 14 },
      Alert: { borderRadiusLG: 12 },
      Segmented: { itemSelectedBg: dark ? '#00C87B' : '#00B56F', itemSelectedColor: '#07140D' },
    },
  }
}
