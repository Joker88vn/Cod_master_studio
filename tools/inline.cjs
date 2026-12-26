// Gộp css/js vào một file HTML duy nhất để mở trên trình duyệt máy tính
const fs = require('fs'), dir = 'app/src/main/assets/', rd = f => fs.readFileSync(dir + f, 'utf8');
process.stdout.write(rd('index.html').replace(/<link rel="stylesheet" href="(.+?)">/g, (_, f) => '<style>' + rd(f) + '</style>').replace(/<script src="(.+?)"><\/script>/g, (_, f) => '<script>' + rd(f) + '</script>'));
