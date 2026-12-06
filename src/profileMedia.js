export function mergeProfileMedia({
  photoURL = '',
  photoPublicId = '',
  coverPhotoURL = '',
  coverPhotoPublicId = '',
  uploadedPhoto = null,
  uploadedCover = null,
}) {
  if (uploadedPhoto && (!uploadedPhoto.url || !uploadedPhoto.publicId)) {
    throw new Error('Cloudinary must return a valid URL and public ID for the profile photo.');
  }
  if (uploadedCover && (!uploadedCover.url || !uploadedCover.publicId)) {
    throw new Error('Cloudinary must return a valid URL and public ID for the cover photo.');
  }
  return {
    photoURL: uploadedPhoto ? uploadedPhoto.url : photoURL || '',
    photoPublicId: uploadedPhoto ? uploadedPhoto.publicId : photoPublicId || '',
    coverPhotoURL: uploadedCover ? uploadedCover.url : coverPhotoURL || '',
    coverPhotoPublicId: uploadedCover ? uploadedCover.publicId : coverPhotoPublicId || '',
  };
}
