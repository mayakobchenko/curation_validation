import '@ant-design/v5-patch-for-react-19'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { ConfigProvider } from 'antd'
import '@ebrains/assets/styles/vars.css'
import App from './App.jsx'
import 'antd/dist/reset.css'
import './index.css'
import { antdTheme, useSystemDark } from './theme.js'

function Root() {
  const dark = useSystemDark()
  return (
    <ConfigProvider theme={antdTheme(dark)}>
      <App />
    </ConfigProvider>
  )
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
)
