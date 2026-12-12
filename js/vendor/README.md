# Math.js dùng trong máy tính V-ACT

`mathjs-15.3.0.js` chứa các hàm dùng trong máy tính và phần phụ thuộc của Math.js. Trình duyệt tải bản này khi người học mở Máy tính. Xem giấy phép và thông báo trong các tệp đi kèm.

Để tạo lại bản đóng gói, cài `mathjs@15.3.0` và `esbuild@0.28.2` trong một thư mục tạm. Tạo `entry.js` ở thư mục đó với nội dung sau.

```js
export {
  parse, format, fraction, complex, add, subtract, multiply, divide, pow, mod, unaryMinus,
  abs, sqrt, cbrt, exp, log, log10, sin, cos, tan, asin, acos, atan, sinh, cosh, tanh,
  factorial, combinations, permutations, gcd, lcm, floor, ceil, round, re, im, conj, arg,
  det, inv, transpose, lusolve, dot, cross, norm, eigs, mean, std, median, min, max, erf
} from 'mathjs';
```

Chạy `npx esbuild entry.js --bundle --minify --format=esm --legal-comments=eof --outfile=mathjs-15.3.0.js`, rồi chép tệp kết quả vào thư mục này. Khi nâng phiên bản, cập nhật tệp giấy phép, đường dẫn import và chạy `npm test`.

## KaTeX

Tải `katex@0.16.47` bằng `npm pack`. Thư mục `katex` dùng `LICENSE`,
`dist/katex.min.css` và các phông `dist/fonts/*.woff2` từ gói đó. Tạo `katex.mjs`
từ `dist/katex.mjs` bằng `esbuild@0.28.2 --minify --format=esm --legal-comments=eof`.
Trình duyệt chỉ tải KaTeX khi gặp công thức cần hiển thị hoặc kiểm tra.
