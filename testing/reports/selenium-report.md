# Selenium Web 自动化回归结果（20261220-193916）
- 目标地址：http://127.0.0.1:8000/files
- 测试账号：sel_user_193916866（脚本自动注册）
- 浏览器：Chrome 158.0.8127.110 / chromedriver 158.0.8127.107
- 用例：12 项，通过 12 项，失败 0 项

| 序号 | 用例步骤 | 结果 | 实际结果 |
| --- | --- | --- | --- |
| 1 | 打开 /files 展示登录表单 | PASS | title=野猪代取 · 我的文件，登录表单可见 |
| 2 | 错误密码登录被拒绝 | PASS | toast=账号或密码错误，仍停留登录表单=True |
| 3 | 正确账号登录进入文件管理 | PASS | 上传表单可见，会话 token 已写入 sessionStorage（长度 43） |
| 4 | 上传合法 txt 文件成功 | PASS | toast=上传成功，列表新增 id=633eaeb480e74b84b4bac7a906f3b0f1，展示 sel-doc-193916866.txt · 删除 |
| 5 | 不支持扩展名在上传前被拦截 | PASS | toast=仅支持 png、jpg、jpeg、webp、pdf、txt，列表条数保持 1 |
| 6 | 头像用途上传 txt 被拦截 | PASS | toast=头像仅支持图片格式，列表仍为 1 条 |
| 7 | 按用途筛选文件列表 | PASS | avatar 筛选为空；切回 attachment 恢复 1 条，分页=第 1 页 / 共 1 个 |
| 8 | 生成签名预览链接 | PASS | toast=预览链接已生成（5 分钟内有效）；预览 URL 已签名=True（http://127.0.0.1:9000/campus-files-e2e/uploads/633eaeb480e74b84b4bac7a906f3b0f1） |
| 9 | 下载文件内容完整 | PASS | 下载 Blob 大小=37 字节，类型=application/octet-stream |
| 10 | 刷新后会话与列表保持一致 | PASS | 刷新后仍保持登录，列表仍含 id=633eaeb480e74b84b4bac7a906f3b0f1 |
| 11 | 缓存一致性与下载安全头校验 | PASS | 两次元数据响应完全一致=True（179 字符，二次命中 Redis 缓存）；下载 200，Content-Disposition 含 attachment，nosniff 头=nosniff |
| 12 | 删除文件后列表与缓存同步失效 | PASS | toast=已删除；刷新后列表为空；再次请求元数据返回 404（缓存已失效） |
