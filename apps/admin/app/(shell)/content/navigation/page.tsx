import { permanentRedirect } from 'next/navigation';

/** The older Menus form: the Browse menu has its own editor in CMS › Menus (Menus PR 3.2). */
export default function NavigationPage() {
  permanentRedirect('/content/menus/browse');
}
