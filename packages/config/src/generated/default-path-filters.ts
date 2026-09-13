/**
 * 이 파일은 자동 생성된다. 직접 수정하지 말 것.
 * 출처: docs.coderabbit.ai/configuration/path-instructions 의 "Default ignored paths"
 * 생성 스크립트: scripts/gen-path-filters.mjs
 *
 * CodeRabbit이 기본으로 리뷰에서 제외하는 경로 137개.
 * 사용자가 `path_filters`에 `!` 없는 패턴을 넣으면 이 기본 제외를 무력화할 수 있다 (ADR-0006).
 */

export const DEFAULT_PATH_FILTERS = [
  '!**/dist/**', // Build output directory
  '!**/node_modules/**', // Node.js dependencies
  '!**/.svelte-kit/**', // SvelteKit build directory
  '!**/.webpack/**', // Webpack build directory
  '!**/.yarn/**', // Yarn cache directory
  '!**/.docusaurus/**', // Docusaurus build directory
  '!**/.temp/**', // Temporary files directory
  '!**/.cache/**', // Cache directory
  '!**/.next/**', // Next.js build directory
  '!**/.nuxt/**', // Nuxt.js build directory
  '!**/package-lock.json', // npm lock file
  '!**/yarn.lock', // Yarn lock file
  '!**/pnpm-lock.yaml', // pnpm lock file
  '!**/bun.lockb', // Bun lock file
  '!**/*.lock', // Generic lock files
  '!**/generated/**', // Generated code directory
  '!**/@generated/**', // Generated code directory (alternative)
  '!**/__generated__/**', // Generated code directory (alternative)
  '!**/__generated/**', // Generated code directory (alternative)
  '!**/_generated/**', // Generated code directory (alternative)
  '!**/gen/**', // Generated code directory (alternative)
  '!**/@gen/**', // Generated code directory (alternative)
  '!**/__gen__/**', // Generated code directory (alternative)
  '!**/__gen/**', // Generated code directory (alternative)
  '!**/_gen/**', // Generated code directory (alternative)
  '!**/*.generated.*', // Generated File Suffix
  '!**/*.app', // Application bundle
  '!**/*.bin', // Binary file
  '!**/*.class', // Java compiled class
  '!**/*.dll', // Windows dynamic library
  '!**/*.dylib', // macOS dynamic library
  '!**/*.exe', // Windows executable
  '!**/*.o', // Object file
  '!**/*.so', // Shared object file
  '!**/*.wasm', // WebAssembly file
  '!**/*.bz2', // Bzip2 archive
  '!**/*.gz', // Gzip archive
  '!**/*.xz', // XZ archive
  '!**/*.zip', // ZIP archive
  '!**/*.7z', // 7-Zip archive
  '!**/*.rar', // RAR archive
  '!**/*.zst', // Zstandard archive
  '!**/*.tar', // TAR archive
  '!**/*.jar', // Java archive
  '!**/*.war', // Web application archive
  '!**/*.nar', // NAR archive
  '!**/*.mp3', // MP3 audio
  '!**/*.wav', // WAV audio
  '!**/*.wma', // WMA audio
  '!**/*.mp4', // MP4 video
  '!**/*.avi', // AVI video
  '!**/*.mkv', // MKV video
  '!**/*.wmv', // WMV video
  '!**/*.m4a', // M4A audio
  '!**/*.m4v', // M4V video
  '!**/*.3gp', // 3GP video
  '!**/*.3g2', // 3G2 video
  '!**/*.rm', // RealMedia video
  '!**/*.mov', // QuickTime video
  '!**/*.flv', // Flash video
  '!**/*.swf', // Flash animation
  '!**/*.flac', // FLAC audio
  '!**/*.ogg', // OGG audio
  '!**/*.ico', // Icon file
  '!**/*.svg', // SVG image
  '!**/*.jpeg', // JPEG image
  '!**/*.jpg', // JPEG image
  '!**/*.png', // PNG image
  '!**/*.gif', // GIF image
  '!**/*.bmp', // BMP image
  '!**/*.tiff', // TIFF image
  '!**/*.webm', // WebM image
  '!**/*.ttf', // TrueType font
  '!**/*.otf', // OpenType font
  '!**/*.woff', // Web Open Font Format
  '!**/*.woff2', // Web Open Font Format 2
  '!**/*.eot', // Embedded OpenType font
  '!**/*.pdf', // PDF document
  '!**/*.doc', // Word document
  '!**/*.docx', // Word document
  '!**/*.xls', // Excel spreadsheet
  '!**/*.xlsx', // Excel spreadsheet
  '!**/*.ppt', // PowerPoint presentation
  '!**/*.pptx', // PowerPoint presentation
  '!**/*.csv', // CSV data file
  '!**/*.tsv', // TSV data file
  '!**/*.dat', // Data file
  '!**/*.db', // Database file
  '!**/*.parquet', // Parquet data file
  '!**/tags', // Tags file
  '!**/.tags', // Tags file
  '!**/TAGS', // Tags file
  '!**/.TAGS', // Tags file
  '!**/.DS_Store', // macOS system file
  '!**/.cscope.files', // Cscope files
  '!**/.cscope.out', // Cscope output
  '!**/.cscope.in.out', // Cscope input/output
  '!**/.cscope.po.out', // Cscope output
  '!**/*.log', // Log file
  '!**/*.map', // Source map
  '!**/*.out', // Output file
  '!**/*.sum', // Checksum file
  '!**/*.work', // Work file
  '!**/*.md5sum', // MD5 checksum file
  '!**/*.tga', // Targa image
  '!**/*.dds', // DirectDraw surface
  '!**/*.psd', // Photoshop document
  '!**/*.fbx', // FBX 3D model
  '!**/*.obj', // OBJ 3D model
  '!**/*.blend', // Blender file
  '!**/*.dae', // COLLADA 3D model
  '!**/*.gltf', // GL Transmission Format
  '!**/*.hlsl', // HLSL shader
  '!**/*.glsl', // GLSL shader
  '!**/*.unity', // Unity scene
  '!**/*.umap', // Unreal map
  '!**/*.prefab', // Unity prefab
  '!**/*.mat', // Material file
  '!**/*.shader', // Shader file
  '!**/*.shadergraph', // Shader graph
  '!**/*.sav', // Save file
  '!**/*.scene', // Scene file
  '!**/*.asset', // Asset file
  '!**/*.pyc', // Python compiled file
  '!**/*.pyd', // Python dynamic module
  '!**/*.pyo', // Python optimized file
  '!**/*.pkl', // Python pickle file
  '!**/*.pickle', // Python pickle file
  '!**/*.pb.go', // Protocol buffer Go file
  '!**/*.pb.gw.go', // Protocol buffer gateway Go file
  '!**/*.tfstate', // Terraform state file
  '!**/*.tfstate.backup', // Terraform state backup
  '!**/*.xcworkspace/contents.xcworkspacedata', // Xcode workspace metadata
  '!**/Package.resolved', // Swift Package Manager resolved-dependencies file
  '!**/*.min.js', // Minified JavaScript
  '!**/*.min.js.map', // Minified JavaScript source map
  '!**/*.min.css', // Minified CSS
] as const
