// Pack "category-pictures": a picture on each category the scenario names, set as an admin does in
// the category editor. A category that has one keeps it, so a second run changes nothing.
import { photoFile } from '../media.mjs';

export async function categoryPicturesPack({ admin, scenario, categoryIds, log }) {
  const pictures = Object.entries(scenario.categoryPhotos);
  let made = 0;
  for (const [slug, photo] of pictures) {
    const path = `/catalog/admin/categories/${categoryIds.get(slug)}`;
    const { category, details } = await admin.ok('GET', path);
    if (details.imageId !== null) continue;
    await admin.ok('PUT', `${path}/image`, {
      version: category.version,
      data: await photoFile(photo),
    });
    made += 1;
  }
  log(`  ${pictures.length} categories with a picture (${made} new)`);
}
