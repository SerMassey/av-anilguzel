const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');
const { marked } = require('marked');
const SITE_URL = "https://www.anilguzel.av.tr";

marked.setOptions({
    gfm: true,
    headerIds: true,
    mangle: false,
    sanitize: false // HTML etiketlerinin filtrelenmesini engeller
});

const postsDirectory = path.join(__dirname, '_posts');
const outputDirectory = path.join(__dirname, 'makaleler');
const templatePath = path.join(__dirname, 'makale-sablonu.html');
const makalelerHtmlPath = path.join(__dirname, 'makaleler.html');
const sitemapPath = path.join(__dirname, 'sitemap.xml');

const baseUrl = 'https://anilguzel.av.tr';

function escapeHtmlAttribute(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function generatePosts() {
    if (!fs.existsSync(postsDirectory)) {
        console.log('_posts klasörü bulunamadı!');
        return;
    }

    // 1. TEMİZLİK: makaleler klasöründeki eski HTML dosyalarının hepsini temizle
    if (fs.existsSync(outputDirectory)) {
        const oldHtmlFiles = fs.readdirSync(outputDirectory).filter(file => path.extname(file) === '.html');
        oldHtmlFiles.forEach(file => {
            fs.unlinkSync(path.join(outputDirectory, file));
        });
        console.log('Eski makale HTML dosyaları temizlendi.');
    } else {
        fs.mkdirSync(outputDirectory, { recursive: true });
    }

    const files = fs.readdirSync(postsDirectory).filter(file => path.extname(file) === '.md');
    if (files.length === 0) {
        console.log('_posts içinde .md dosyası bulunamadı.');
        updateMakalelerPage([]);
        updateSitemap([]);
        return;
    }

    const template = fs.readFileSync(templatePath, 'utf8');
    let postsData = [];

    // 2. Her bir .md dosyasını oku ve güncel HTML sayfalarını üret
    files.forEach(file => {
        const filePath = path.join(postsDirectory, file);
        const fileContent = fs.readFileSync(filePath, 'utf8');
        
        const { data, content } = matter(fileContent);
        let htmlContent = marked.parse(content, {
            headerIds: true,
            mangle: false
        });

        // H2, H3 ve H4 başlıklarını tarar, ID atar ve TOC oluşturur
        const processedResult = processHeadingsAndToc(htmlContent);
        htmlContent = processedResult.html;
        let tocHtml = processedResult.toc;

        // İçindekiler tablosunu İLK BAŞLIKTAN HEMEN ÖNCEYE yerleştir
        if (tocHtml) {
            if (htmlContent.includes('[ICINDEKILER]')) {
                htmlContent = htmlContent.replace('[ICINDEKILER]', tocHtml);
            } else {
                const firstHeadingMatch = htmlContent.match(/<h[2-4]/);
                if (firstHeadingMatch) {
                    const firstIdx = htmlContent.indexOf(firstHeadingMatch[0]);
                    htmlContent = htmlContent.slice(0, firstIdx) + tocHtml + htmlContent.slice(firstIdx);
                } else {
                    htmlContent = tocHtml + htmlContent;
                }
            }
        }

        const slug = file.replace(/\.md$/, '');
        const outputFilePath = path.join(outputDirectory, `${slug}.html`);
        const canonicalUrl = buildCanonicalUrl(`${slug}.html`);
        const canonicalTag = `<link rel="canonical" href="${canonicalUrl}">`;

        const formattedDate = data.date ? new Date(data.date).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
        const tag = data.tag || 'Genel';

        let finalHtml = template
            .replace(/{{TITLE}}/g, data.title || 'Makale')
            .replace(/{{DESCRIPTION}}/g, escapeHtmlAttribute(data.description || ''))
            .replace(/{{TAG}}/g, tag)
            .replace(/{{DATE}}/g, formattedDate)
            .replace(/{{CONTENT}}/g, htmlContent);

        if (finalHtml.includes('{{CANONICAL_URL}}')) {
            finalHtml = finalHtml.replace(/{{CANONICAL_URL}}/g, canonicalUrl);
        } else if (!/rel=["']canonical["']/i.test(finalHtml) && /<\/head>/i.test(finalHtml)) {
            finalHtml = finalHtml.replace(/<\/head>/i, `    ${canonicalTag}\n</head>`);
        }

        fs.writeFileSync(outputFilePath, finalHtml);
        console.log(`Oluşturuldu: makaleler/${slug}.html`);

        postsData.push({
            title: data.title || 'Başlıksız Makale',
            date: formattedDate,
            rawDate: data.date ? new Date(data.date) : new Date(0),
            tag: tag,
            description: data.description || 'Bilgilendirme yazımızın detayları için tıklayın.',
            url: `makaleler/${slug}.html`,
            categorySlug: getCategorySlug(tag)
        });
    });

    // Tarihe göre yeniden eskiye sırala
    postsData.sort((a, b) => b.rawDate - a.rawDate);

    // 3. makaleler.html sayfasını güncelle
    updateMakalelerPage(postsData);

    // 4. sitemap.xml dosyasını otomatik güncelle
    updateSitemap(postsData);
}

// Tüm başlık seviyelerini (H2, H3, H4) kusursuz tarayan akıllı fonksiyon
function processHeadingsAndToc(htmlContent) {
    const headingRegex = /<h([2-4])(.*?)>(.*?)<\/h\1>/g;
    let match;
    let modifiedHtml = htmlContent;
    let headingsList = [];

    while ((match = headingRegex.exec(htmlContent)) !== null) {
        const level = parseInt(match[1]);
        const originalFullTag = match[0];
        const text = match[3].replace(/<\/?[^>]+(>|$)/g, ""); // HTML taglerini temizle
        
        const slug = text.toLowerCase()
            .replace(/[^a-z0-9çğİıöşü]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');

        headingsList.push({ level, text, slug, originalFullTag });
    }

    if (headingsList.length === 0) return { html: htmlContent, toc: '' };

    // Başlıklara id ekle
    headingsList.forEach((h) => {
        const newTag = `<h${h.level} id="${h.slug}">${h.text}</h${h.level}>`;
        modifiedHtml = modifiedHtml.replace(h.originalFullTag, newTag);
    });

    // TOC HTML oluştur
    let tocHtml = '<nav class="article-toc"><div class="article-toc-title">İçindekiler</div><ul>';
    let currentLevel = headingsList[0].level;

    headingsList.forEach((h, index) => {
        if (h.level > currentLevel) {
            tocHtml += '<ul>';
        } else if (h.level < currentLevel) {
            tocHtml += '</ul></li>';
        } else if (index > 0) {
            tocHtml += '</li>';
        }

        tocHtml += `<li><a href="#${h.slug}">${h.text}</a>`;
        currentLevel = h.level;
    });
    tocHtml += '</li></ul></nav>';

    return { html: modifiedHtml, toc: tocHtml };
}

function getCategorySlug(tag) {
    if (tag.includes("Ceza")) return "ceza";
    if (tag.includes("Gayrimenkul")) return "gayrimenkul";
    if (tag.includes("İş")) return "is-hukuku";
    if (tag.includes("Aile")) return "aile";
    if (tag.includes("Miras")) return "miras";
    if (tag.includes("Şirketler")) return "sirketler";
    if (tag.includes("Ticaret")) return "ticaret";
    if (tag.includes("Borçlar")) return "borclar";
    if (tag.includes("Sözleşmeler")) return "sozlesmeler";
    if (tag.includes("Yabancilar")) return "yabancilar";
    if (tag.includes("İcra")) return "icra";
    if (tag.includes("İdare")) return "idare";
    return "genel";
}

function updateMakalelerPage(posts) {
    if (!fs.existsSync(makalelerHtmlPath)) return;

    let htmlContent = fs.readFileSync(makalelerHtmlPath, 'utf8');
    let cardsHtml = '';
    let counts = { 
        "is-hukuku": 0, 
        "gayrimenkul": 0, 
        "ceza": 0, 
        "aile": 0, 
        "miras": 0, 
        "sirketler": 0, 
        "ticaret": 0, 
        "borclar": 0,
        "sozlesmeler": 0,
        "yabancilar": 0,
        "icra": 0,
        "idare": 0,
        "genel": 0 
    };

    if (posts.length === 0) {
        cardsHtml = '<p style="padding: 20px; color: #666;">Henüz makale yayınlanmadı.</p>';
    } else {
        posts.forEach(post => {
            if (counts[post.categorySlug] !== undefined) {
                counts[post.categorySlug]++;
            } else {
                counts.genel++;
            }

            cardsHtml += `
                <article class="blog-card" data-category="${post.categorySlug}">
                    <div class="blog-content">
                        <span class="blog-date">${post.date}</span>
                        <h2><a href="${post.url}">${post.title}</a></h2>
                        <p>${post.description}</p>
                        <a href="${post.url}" class="read-more">Devamını Oku →</a>
                    </div>
                </article>
            `;
        });
    }

    const startMarker = '<!-- BLOG-LIST-START -->';
    const endMarker = '<!-- BLOG-LIST-END -->';
    
    const startIndex = htmlContent.indexOf(startMarker);
    const endIndex = htmlContent.indexOf(endMarker);

    if (startIndex !== -1 && endIndex !== -1) {
        const before = htmlContent.substring(0, startIndex + startMarker.length);
        const after = htmlContent.substring(endIndex);
        
        htmlContent = before + '\n' + cardsHtml + '\n    ' + after;
    }

    htmlContent = htmlContent.replace(/<span id="count-is-hukuku">\(\d+\)<\/span>/, `<span id="count-is-hukuku">(${counts["is-hukuku"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-gayrimenkul">\(\d+\)<\/span>/, `<span id="count-gayrimenkul">(${counts["gayrimenkul"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-ceza">\(\d+\)<\/span>/, `<span id="count-ceza">(${counts["ceza"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-aile">\(\d+\)<\/span>/, `<span id="count-aile">(${counts["aile"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-miras">\(\d+\)<\/span>/, `<span id="count-miras">(${counts["miras"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-sirketler">\(\d+\)<\/span>/, `<span id="count-sirketler">(${counts["sirketler"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-ticaret">\(\d+\)<\/span>/, `<span id="count-ticaret">(${counts["ticaret"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-borclar">\(\d+\)<\/span>/, `<span id="count-borclar">(${counts["borclar"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-sozlesmeler">\(\d+\)<\/span>/, `<span id="count-sozlesmeler">(${counts["sozlesmeler"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-yabancilar">\(\d+\)<\/span>/, `<span id="count-yabancilar">(${counts["yabancilar"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-icra">\(\d+\)<\/span>/, `<span id="count-icra">(${counts["icra"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-idare">\(\d+\)<\/span>/, `<span id="count-idare">(${counts["idare"]})</span>`);
    htmlContent = htmlContent.replace(/<span id="count-genel">\(\d+\)<\/span>/, `<span id="count-genel">(${counts["genel"]})</span>`);

    fs.writeFileSync(makalelerHtmlPath, htmlContent);
    console.log('makaleler.html başarıyla güncellendi.');
}

function updateSitemap(posts) {
    const staticPages = [
        // Kök dizin (TR)
        { loc: `${SITE_URL}/`, changefreq: 'weekly', priority: '1.0' },
        { loc: `${SITE_URL}/kurumsal.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/hizmetler.html`, changefreq: 'monthly', priority: '0.9' },
        { loc: `${SITE_URL}/hukuki-surecler-ve-bilgilendirme.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/makaleler.html`, changefreq: 'weekly', priority: '0.8' },
        { loc: `${SITE_URL}/iletisim.html`, changefreq: 'monthly', priority: '0.7' },
        { loc: `${SITE_URL}/kvkk.html`, changefreq: 'yearly', priority: '0.3' },
        { loc: `${SITE_URL}/cerez-politikasi.html`, changefreq: 'yearly', priority: '0.3' },

        // Alanlar (TR)
        { loc: `${SITE_URL}/alanlar/aile-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/borclar-ve-tazminat-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/ceza-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/gayrimenkul-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/icra-ve-iflas-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/idare-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/is-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/miras-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/sirketler-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/sozlesmeler-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/ticaret-hukuku.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/alanlar/yabancilar-hukuku.html`, changefreq: 'monthly', priority: '0.8' },

        // İngilizce (EN)
        { loc: `${SITE_URL}/en/`, changefreq: 'weekly', priority: '0.9' },
        { loc: `${SITE_URL}/en/about.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/services.html`, changefreq: 'monthly', priority: '0.9' },
        { loc: `${SITE_URL}/en/contact.html`, changefreq: 'monthly', priority: '0.7' },
        { loc: `${SITE_URL}/en/administrative-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/commercial-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/contract-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/corporate-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/criminal-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/enforcement-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/family-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/foreigners-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/inheritance-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/labour-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/obligations-law.html`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${SITE_URL}/en/real-estate-law.html`, changefreq: 'monthly', priority: '0.8' }
    ];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

    staticPages.forEach(page => {
        xml += `  <url>\n`;
        xml += `    <loc>${page.loc}</loc>\n`;
        xml += `    <changefreq>${page.changefreq}</changefreq>\n`;
        xml += `    <priority>${page.priority}</priority>\n`;
        xml += `  </url>\n`;
    });

    posts.forEach(post => {
        xml += `  <url>\n`;
        xml += `    <loc>${SITE_URL}/${post.url}</loc>\n`;
        xml += `    <changefreq>monthly</changefreq>\n`;
        xml += `    <priority>0.6</priority>\n`;
        xml += `  </url>\n`;
    });

    xml += `</urlset>`;

    fs.writeFileSync(sitemapPath, xml);
    console.log('sitemap.xml başarıyla güncellendi.');
}

// link=canonical basma

function buildCanonicalUrl(outputFileName) {
  const cleanName = String(outputFileName).replace(/^\/+/, "");
  return `${SITE_URL}/makaleler/${cleanName}`;
}

generatePosts();